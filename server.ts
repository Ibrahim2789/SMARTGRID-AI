import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { getLastMigrationStatus, runDatabaseMigrations } from './backend/db_migrate.ts';

const PYTHON_HOST = '127.0.0.1';
const PYTHON_PORT = Number(process.env.PYTHON_BACKEND_PORT) || 8001;

let pythonProcess: ChildProcess | null = null;
let isShuttingDown = false;
let isStarting = false;
let isPythonReady = false;
let pythonBootPromise: Promise<void> | null = null;

function checkHealth(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: PYTHON_HOST,
        port: PYTHON_PORT,
        path: '/api/health',
        timeout: 400
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function startPythonFastApiBackend(): Promise<void> {
  if (await checkHealth()) {
    isPythonReady = true;
    return;
  }
  if (isStarting && pythonBootPromise) {
    return pythonBootPromise;
  }
  isStarting = true;

  pythonBootPromise = new Promise((resolve) => {
    const backendDir = path.resolve(process.cwd(), 'backend');
    const mainScript = path.join(backendDir, 'main.py');

    pythonProcess = spawn('python3', [mainScript], {
      cwd: backendDir,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        PYTHON_BACKEND_HOST: PYTHON_HOST,
        PYTHON_BACKEND_PORT: String(PYTHON_PORT)
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let resolved = false;
    const markReady = (healthy = true) => {
      isStarting = false;
      if (healthy) {
        isPythonReady = true;
      }
      if (!resolved) {
        resolved = true;
        resolve();
      }
    };

    pythonProcess.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      process.stdout.write(text);
      if (text.includes('Listening on') || text.includes('Uvicorn running on') || text.includes('already active')) {
        markReady(true);
      }
    });

    pythonProcess.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      process.stderr.write(text);
      if (text.includes('Uvicorn running on')) {
        markReady(true);
      }
    });

    pythonProcess.on('exit', (code, signal) => {
      pythonProcess = null;
      isStarting = false;
      isPythonReady = false;
      if (!isShuttingDown && code !== 0) {
        console.warn(
          `[Python FastAPI Backend] Exited (code=${code}, signal=${signal}). Checking status in 2s...`
        );
        setTimeout(async () => {
          if (!isShuttingDown && !(await checkHealth())) {
            startPythonFastApiBackend().catch(() => {});
          }
        }, 2000);
      }
    });

    // Fallback readiness poll on /api/health
    const pollInterval = setInterval(async () => {
      if (await checkHealth()) {
        clearInterval(pollInterval);
        markReady(true);
      }
    }, 150);

    setTimeout(() => {
      clearInterval(pollInterval);
      markReady(false);
    }, 6000);
  });

  return pythonBootPromise;
}

async function ensurePythonBackendReady(maxWaitMs = 8000): Promise<boolean> {
  if (isPythonReady) {
    return true;
  }
  if (await checkHealth()) {
    isPythonReady = true;
    return true;
  }
  void startPythonFastApiBackend().catch(() => {});
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
    if (await checkHealth()) {
      isPythonReady = true;
      return true;
    }
  }
  return false;
}

function stopPythonBackend() {
  isShuttingDown = true;
  isPythonReady = false;
  if (pythonProcess && !pythonProcess.killed) {
    pythonProcess.kill('SIGTERM');
  }
}

process.on('SIGINT', () => {
  stopPythonBackend();
  process.exit(0);
});

process.on('SIGTERM', () => {
  stopPythonBackend();
  process.exit(0);
});

async function startServer() {
  // Kick off migration check and Python FastAPI backend concurrently so port 3000 binds fast
  void runDatabaseMigrations()
    .catch((err) => {
      console.error('[DB Migration] Unexpected startup error:', err);
    })
    .finally(() => {
      void startPythonFastApiBackend().catch(() => {});
    });

  const app = express();

  app.get('/api/database/migration-status', (_req: Request, res: Response) => {
    res.json(getLastMigrationStatus());
  });

  // Reverse proxy all /api/* requests directly to the Python FastAPI server on port 8001
  app.use('/api', async (req: Request, res: Response) => {
    const ready = await ensurePythonBackendReady(8000);
    if (!ready) {
      if (!res.headersSent) {
        res.status(503).json({
          error: 'Python FastAPI backend is still starting up. Please retry in a moment.'
        });
      }
      return;
    }

    const targetPath = req.originalUrl || req.url;
    const forwardHeaders: Record<string, string | string[] | undefined> = {
      ...req.headers,
      host: `${PYTHON_HOST}:${PYTHON_PORT}`
    };

    const proxyReq = http.request(
      {
        hostname: PYTHON_HOST,
        port: PYTHON_PORT,
        path: targetPath,
        method: req.method,
        headers: forwardHeaders
      },
      (proxyRes) => {
        res.status(proxyRes.statusCode || 500);
        Object.entries(proxyRes.headers).forEach(([key, value]) => {
          if (value !== undefined) {
            res.setHeader(key, value);
          }
        });
        proxyRes.pipe(res, { end: true });
      }
    );

    proxyReq.on('error', (err) => {
      isPythonReady = false;
      if (!res.headersSent) {
        res.status(502).json({
          error: 'Python FastAPI backend is temporarily unreachable.',
          details: err.message
        });
      }
    });

    req.pipe(proxyReq, { end: true });
  });

  // Vite Dev Middleware or Production Static Assets on Port 3000
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = isProd
    ? Number(process.env.PORT) || 3000
    : Number(process.env.DEFAULT_APP_PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `SmartGrid AI Gateway on http://0.0.0.0:${PORT} -> Proxying /api/* to Python FastAPI Backend on http://${PYTHON_HOST}:${PYTHON_PORT}`
    );
  });
}

startServer();
