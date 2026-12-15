<div align="center">

# ⚡ SMARTGRID AI

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:E9DDF8,45:C9A7EB,100:FFB36B&height=220&section=header&text=SMARTGRID%20AI&fontSize=55&fontColor=49345F&animation=fadeIn&fontAlignY=35&desc=AI-Powered%20University%20Timetable%20Optimization&descSize=17&descColor=49345F&descAlignY=58" width="100%"/>

<a href="https://readme-typing-svg.demolab.com">
<img src="https://readme-typing-svg.demolab.com?font=Fira+Code&weight=600&size=18&pause=1200&color=9B69C7&center=true&vCenter=true&width=650&height=55&lines=Intelligent+Academic+Scheduling;825+Sessions+Successfully+Scheduled;Hybrid+AI+Optimization+Engine;100%25+Credit+Fulfillment;Zero+Reported+Hard+Conflicts" alt="Typing SVG"/>
</a>

<br/><br/>

<a href="https://smartgrid-ai-d9m5.onrender.com">
<img src="https://img.shields.io/badge/🚀_LIVE_DEMO-Explore_SMARTGRID_AI-C18AE0?style=for-the-badge" />
</a>

<br/><br/>

![React](https://img.shields.io/badge/React-E9DDF8?style=for-the-badge&logo=react&logoColor=7952A3)
![TypeScript](https://img.shields.io/badge/TypeScript-DCC8F2?style=for-the-badge&logo=typescript&logoColor=49345F)
![Python](https://img.shields.io/badge/Python-FFE0C2?style=for-the-badge&logo=python&logoColor=9A542B)
![FastAPI](https://img.shields.io/badge/FastAPI-FFD3A8?style=for-the-badge&logo=fastapi&logoColor=9A542B)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-E9DDF8?style=for-the-badge&logo=postgresql&logoColor=7952A3)
![Supabase](https://img.shields.io/badge/Supabase-FFE0C2?style=for-the-badge&logo=supabase&logoColor=9A542B)

<br/>

**Intelligent Scheduling. Optimized Resources. Conflict-Free Timetables.**

</div>

---

## 📌 Overview

**SMARTGRID AI** is an AI-powered university timetable optimization system designed to automate complex academic scheduling.

Traditional university timetable scheduling involves managing numerous interconnected constraints, including faculty availability, classroom allocation, laboratory requirements, course assignments, and section conflicts.

SMARTGRID AI combines graph coloring, constraint handling, and hybrid optimization algorithms to generate feasible, conflict-free academic timetables while satisfying institutional scheduling requirements.

The system provides an integrated platform for academic data management, automated timetable generation, validation, and publication.

**Data Source:** SEECS — Fall Semester 2026 Academic Scheduling Data.

**Dataset:** 825 required timetable sessions covering multiple departments, academic programs, batches, sections, lectures, and laboratory sessions.

---

## ✨ Key Features

<table>
<tr>
<td width="50%">

<h3>🧠 Intelligent Scheduling</h3>

Automated timetable generation using graph coloring and hybrid optimization algorithms.

</td>
<td width="50%">

<h3>⚙️ Constraint Management</h3>

Handles faculty, classroom, laboratory, section, and scheduling constraints.

</td>
</tr>

<tr>
<td width="50%">

<h3>🏫 Academic Management</h3>

Organizes departments, programs, batches, sections, courses, and faculty assignments.

</td>
<td width="50%">

<h3>📊 Automated Validation</h3>

Validates generated schedules and identifies potential scheduling conflicts.

</td>
</tr>

<tr>
<td width="50%">

<h3>👨‍🏫 Resource Allocation</h3>

Manages instructor assignments, laboratory engineers, classrooms, and laboratories.

</td>
<td width="50%">

<h3>📅 Timetable Publication</h3>

Supports timetable generation, draft management, and publication workflows.

</td>
</tr>

<tr>
<td width="50%">

<h3>🗳️ Student Preferences</h3>

Supports student preference collection through polls and administrative moderation.

</td>
<td width="50%">

<h3>📈 Scheduling Analytics</h3>

Provides scheduling statistics, validation results, and academic coverage information.

</td>
</tr>
</table>

---

## 🧠 AI Optimization Engine

SMARTGRID AI uses a hybrid optimization approach combining multiple algorithms and a dedicated constraint engine.

Rather than relying on a single algorithm, the system combines different optimization techniques to construct and refine timetable solutions.

### Optimization Techniques

| Algorithm | Purpose |
|---|---|
| Graph Coloring (DSatur) | Models scheduling conflicts and helps assign compatible sessions. |
| Constraint Engine | Enforces institutional scheduling requirements. |
| Genetic Algorithm | Explores alternative solutions through selection, crossover, and mutation. |
| Simulated Annealing | Refines timetable arrangements and explores alternative solutions. |
| Tabu Rescheduling | Uses tabu memory to explore alternative placements and avoid recently explored moves. |

### Optimization Workflow

```mermaid
flowchart TD
    A["📚 Academic Data"] --> B["Data Processing"]
    B --> C["Graph Coloring (DSatur)"]
    C --> D["Constraint Engine"]
    D --> E["Genetic Algorithm"]
    E --> F["Simulated Annealing"]
    F --> G["Tabu Rescheduling"]
    G --> H["Timetable Validation"]
    H --> I["✅ Optimized Timetable"]

    style A fill:#E9DDF8,stroke:#A77BCB,color:#49345F
    style B fill:#FFF0DE,stroke:#E9A15B,color:#74451F
    style C fill:#DCC8F2,stroke:#A77BCB,color:#49345F
    style D fill:#FFE0C2,stroke:#E9A15B,color:#74451F
    style E fill:#DCC8F2,stroke:#A77BCB,color:#49345F
    style F fill:#E9DDF8,stroke:#A77BCB,color:#49345F
    style G fill:#FFE0C2,stroke:#E9A15B,color:#74451F
    style H fill:#FFF0DE,stroke:#E9A15B,color:#74451F
    style I fill:#D7F2DF,stroke:#65A77A,color:#245B36
```

---

## 🏗️ System Architecture

SMARTGRID AI follows a modular full-stack architecture.

```mermaid
flowchart TB
    U["👤 University Administrator"]

    subgraph FRONTEND["Frontend Layer"]
        A["React"]
        B["TypeScript"]
    end

    subgraph BACKEND["Backend Layer"]
        C["Express Gateway"]
        D["Python FastAPI"]
        E["AI Optimization Engine"]
        F["Constraint & Validation Engine"]
    end

    subgraph DATABASE["Database Layer"]
        G["Supabase"]
        H["PostgreSQL"]
    end

    U --> A
    A --> B
    B --> C
    C --> D
    D --> E
    D --> F
    D --> G
    G --> H

    style U fill:#FFF0DE,stroke:#E9A15B,color:#74451F
    style A fill:#E9DDF8,stroke:#A77BCB,color:#49345F
    style B fill:#E9DDF8,stroke:#A77BCB,color:#49345F
    style C fill:#FFE0C2,stroke:#E9A15B,color:#74451F
    style D fill:#DCC8F2,stroke:#A77BCB,color:#49345F
    style E fill:#DCC8F2,stroke:#A77BCB,color:#49345F
    style F fill:#FFE0C2,stroke:#E9A15B,color:#74451F
    style G fill:#FFF0DE,stroke:#E9A15B,color:#74451F
    style H fill:#FFF0DE,stroke:#E9A15B,color:#74451F
```

### Technology Stack

| Component | Technologies |
|---|---|
| Frontend | React, TypeScript |
| Styling | CSS |
| Backend Gateway | Node.js, Express |
| API Backend | Python, FastAPI |
| Database | PostgreSQL |
| Database Platform | Supabase |
| Database API | PostgREST |
| Optimization | DSatur, Genetic Algorithm, Simulated Annealing, Tabu Rescheduling |
| Development Environment | Node.js, Python |

---

## 📊 Results & Performance

SMARTGRID AI was evaluated using institutional academic scheduling data from **SEECS — Fall Semester 2026**.

<div align="center">

<table>
<tr>
<td align="center" width="33%">
<h1>825</h1>
<b>Sessions Scheduled</b>
</td>
<td align="center" width="33%">
<h1>100%</h1>
<b>Credit Fulfillment</b>
</td>
<td align="center" width="33%">
<h1>0</h1>
<b>Hard Conflicts</b>
</td>
</tr>
<tr>
<td align="center">
<h2>0</h2>
<b>Unscheduled Sessions</b>
</td>
<td align="center">
<h2>0</h2>
<b>Missing Staff Assignments</b>
</td>
<td align="center">
<h2>100%</h2>
<b>Session Coverage</b>
</td>
</tr>
</table>

</div>

### Validation Breakdown

| Validation Metric | Reported Violations |
|---|---:|
| Section Conflicts | 0 |
| Instructor Conflicts | 0 |
| Lab Engineer Conflicts | 0 |
| Room/Lab Conflicts | 0 |
| Lab Duration Violations | 0 |

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=rect&color=0:E9DDF8,100:FFB36B&height=4&section=header" width="80%"/>

### 🏆 825 / 825 Sessions Successfully Scheduled

**100% Session Coverage · 100% Credit Fulfillment · Zero Reported Hard Conflicts**

<img src="https://capsule-render.vercel.app/api?type=rect&color=0:FFB36B,100:E9DDF8&height=4&section=header" width="80%"/>

</div>

---

## 🎬 Live Application

<div align="center">

### Explore SMARTGRID AI

<a href="https://smartgrid-ai-d9m5.onrender.com">
<img src="https://img.shields.io/badge/OPEN_LIVE_APPLICATION-C18AE0?style=for-the-badge&logo=googlechrome&logoColor=white"/>
</a>

<br/><br/>

Explore the complete university timetable optimization system, including:

| Module | Functionality |
|---|---|
| Admin Dashboard | University management overview |
| Academic Management | Departments, programs, batches, and sections |
| Course & Faculty Assignments | Academic course allocation and instructor assignments |
| Timetable Generation | Automated timetable optimization |
| Generated Timetable | Scheduled lectures, laboratories, faculty, and rooms |
| Validation Report | Scheduling coverage and conflict validation |
| Student Preference Polls | Preference collection and administrative moderation |

</div>

---

## 🚀 Installation & Setup

Follow these instructions to run SMARTGRID AI locally.

### Prerequisites

Make sure you have installed:

- [Node.js](https://nodejs.org/)
- [Python 3](https://www.python.org/)
- [Git](https://git-scm.com/)
- A [Supabase](https://supabase.com/) account.

### 1. Clone the Repository

```bash
git clone YOUR_REPOSITORY_URL
cd SMARTGRID-AI
```

### 2. Configure Supabase

SMARTGRID AI uses Supabase PostgreSQL for database management.

<details>
<summary><b>Step 1 — Create a Supabase Project</b></summary>

1. Open the [Supabase Dashboard](https://supabase.com/dashboard).
2. Sign in to your account.
3. Click **New Project**.
4. Select your organization.
5. Enter a project name, such as `smartgrid-ai`.
6. Set a strong database password.
7. Select your preferred region.
8. Wait for project provisioning to complete.

</details>

<details>
<summary><b>Step 2 — Obtain Supabase Credentials</b></summary>

Navigate to:

**Project Settings → API**

Copy the following credentials:

| Supabase Value | Environment Variable |
|---|---|
| Project URL | `SUPABASE_URL` |
| anon / public key | `SUPABASE_ANON_KEY` |
| service_role / secret key | `SUPABASE_SERVICE_ROLE_KEY` |

Next, navigate to:

**Project Settings → Database**

Copy your PostgreSQL connection URI:

`SUPABASE_DB_URL`

</details>

<details>
<summary><b>Step 3 — Configure Authentication</b></summary>

1. Navigate to **Authentication → Providers**.
2. Ensure the Email provider is enabled.
3. Navigate to **Authentication → URL Configuration**.
4. Set the Site URL:

```text
http://localhost:3000
```

</details>

<details>
<summary><b>Step 4 — Configure Environment Variables</b></summary>

From the project root, create your `.env` file using `.env.example`.

**Windows PowerShell:**

```powershell
Copy-Item .env.example .env
```

**macOS / Linux:**

```bash
cp .env.example .env
```

Open `.env` and configure:

```env
SUPABASE_URL=your_supabase_project_url
SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
SUPABASE_DB_URL=your_postgresql_connection_uri
SMARTGRID_AUTH_SECRET=your_secure_auth_secret
```

Replace the example values with your actual credentials.

Keep the following setting disabled by default:

```env
RUN_STARTUP_MIGRATIONS=false
```

The authoritative database schema is `FINAL_SUPABASE_SCHEMA.sql`.

Startup SQL migrations in `backend/db_migrate.ts` are opt-in and execute only when `RUN_STARTUP_MIGRATIONS=true` is explicitly configured.

</details>

<details>
<summary><b>Step 5 — Configure the Database Schema</b></summary>

Use the authoritative `FINAL_SUPABASE_SCHEMA.sql` file to provision the database schema.

1. Open your Supabase project.
2. Navigate to **SQL Editor**.
3. Create a new query.
4. Open and copy the contents of `FINAL_SUPABASE_SCHEMA.sql`.
5. Execute the SQL against your project.
6. Verify that the required database tables have been created.

</details>

### 3. Install Dependencies

**Create a Python virtual environment.**

Windows PowerShell:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r backend/requirements.txt
```

macOS / Linux:

```bash
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install --upgrade pip
python3 -m pip install -r backend/requirements.txt
```

**Install Node.js dependencies.**

From the project root:

```bash
npm install
```

### 4. Start SMARTGRID AI

Start the full-stack development environment:

```bash
npm run dev
```

This starts the development services:

| Service | Address |
|---|---|
| Express Gateway + Vite Frontend | `http://localhost:3000` |
| Python FastAPI Backend | Port `8001` |

### 5. Verify Installation

**Backend Health Check**

```http
GET http://localhost:3000/api/health
```

**Database Connection Status**

```http
GET http://localhost:3000/api/database/status
```

---

## 👥 Meet the Team

<div align="center">

<table>
<tr>
<td align="center" width="33%">

### 👨‍💻
**Muhammad Ibrahim**
</td>
<td align="center" width="33%">

### 👨‍💻
**Usman Sami**
</td>
<td align="center" width="33%">

### 👨‍💻
**Ali Muhammad Khan**
</td>
</tr>
</table>

<br/>

<img src="https://capsule-render.vercel.app/api?type=rect&color=0:E9DDF8,100:FFB36B&height=3&width=70%" />

**Built with 💜, innovation, and teamwork.**

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:E9DDF8,45:C9A7EB,100:FFB36B&height=150&section=footer" width="100%"/>

### ⚡ SMARTGRID AI

**Intelligent Scheduling · Optimized Resources · Conflict-Free Timetables**

<a href="https://smartgrid-ai-d9m5.onrender.com">
<img src="https://img.shields.io/badge/Explore_SMARTGRID_AI-C18AE0?style=for-the-badge&logo=googlechrome&logoColor=white"/>
</a>

</div>