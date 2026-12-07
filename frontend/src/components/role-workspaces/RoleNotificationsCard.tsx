import React, { useMemo, useState } from 'react';
import { Bell, Check, CheckCheck, RefreshCw } from 'lucide-react';
import { BackendNotificationDTO } from '../../services/votingApi';
import { Badge, Button, Card, EmptyState, SegmentedTabs } from '../ui';
import { SkeletonBlock } from '../loading';

export interface RoleNotificationsCardProps {
  title?: string;
  subtitle?: string;
  notifications: BackendNotificationDTO[];
  loading?: boolean;
  markingId?: string | null;
  onMarkRead: (id: string) => void;
  onRefresh?: () => void;
}

function getNotificationTone(type: string): 'orange' | 'violet' | 'cyan' | 'warning' | 'neutral' {
  const t = (type || '').toLowerCase();
  if (t.includes('disruption') || t.includes('cancel') || t.includes('alert')) return 'orange';
  if (t.includes('poll') || t.includes('vote')) return 'violet';
  if (t.includes('timetable') || t.includes('schedule') || t.includes('publish')) return 'cyan';
  if (t.includes('reject') || t.includes('warn')) return 'warning';
  return 'neutral';
}

function formatNotificationLabel(type: string): string {
  const t = (type || 'update').replace(/[_-]+/g, ' ').trim();
  return t.replace(/\b\w/g, c => c.toUpperCase());
}

export const RoleNotificationsCard: React.FC<RoleNotificationsCardProps> = ({
  title = 'Academic Notifications & Updates',
  subtitle = 'Timetable publications, schedule adjustments, and batch notices.',
  notifications,
  loading = false,
  markingId = null,
  onMarkRead,
  onRefresh
}) => {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const unreadCount = useMemo(
    () => notifications.filter(n => !n.is_read).length,
    [notifications]
  );

  const visibleList = useMemo(
    () => (filter === 'unread' ? notifications.filter(n => !n.is_read) : notifications),
    [notifications, filter]
  );

  return (
    <Card
      title={title}
      subtitle={subtitle}
      action={
        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <Badge tone="orange" dot>
              {unreadCount} Unread
            </Badge>
          )}
          {onRefresh && (
            <Button
              variant="secondary"
              size="xs"
              onClick={onRefresh}
              leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />}
            >
              Refresh
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <SegmentedTabs<'all' | 'unread'>
          value={filter}
          onChange={setFilter}
          layoutId="role-notif-filter"
          items={[
            { id: 'all', label: 'All Updates', badge: notifications.length },
            { id: 'unread', label: 'Unread Only', badge: unreadCount }
          ]}
        />

        {loading && notifications.length === 0 ? (
          <div className="space-y-3">
            {[1, 2, 3].map(n => (
              <div
                key={n}
                className="rounded-2xl border border-[#062b42]/10 bg-[#fcf7f1] p-4 space-y-2"
              >
                <SkeletonBlock className="h-3.5 w-36 rounded-md" />
                <SkeletonBlock className="h-4 w-3/4 rounded-md" />
                <SkeletonBlock className="h-3 w-full rounded-md" />
              </div>
            ))}
          </div>
        ) : visibleList.length === 0 ? (
          <EmptyState
            icon={<Bell className="w-5 h-5" />}
            title={filter === 'unread' ? 'No Unread Notifications' : 'No Notifications Yet'}
            description={
              filter === 'unread'
                ? 'All caught up — switch to All Updates to review earlier announcements.'
                : 'Published timetable alerts and rescheduling updates for your role will appear here.'
            }
          />
        ) : (
          <div className="space-y-2.5">
            {visibleList.map(notif => (
              <div
                key={notif.id}
                className={`rounded-[18px] border p-4 transition-colors ${
                  notif.is_read
                    ? 'bg-white border-[#062b42]/10'
                    : 'bg-[#fcf7f1] border-[#ff4a22]/32 shadow-[0_6px_18px_-14px_rgba(255,74,34,0.35)]'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {!notif.is_read && (
                        <span
                          className="w-2 h-2 rounded-full bg-[#ff4a22] shrink-0"
                          aria-label="Unread notification"
                        />
                      )}
                      <Badge tone={getNotificationTone(notif.notification_type)}>
                        {formatNotificationLabel(notif.notification_type)}
                      </Badge>
                      <span className="text-[11px] font-mono-tabular text-[#062b42]/58">
                        {new Date(notif.created_at).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </span>
                    </div>

                    <div className="text-[14px] font-semibold text-[#062b42] leading-snug">
                      {notif.title}
                    </div>
                    <p className="text-[12.5px] text-[#062b42]/74 leading-relaxed">
                      {notif.message}
                    </p>
                  </div>

                  <div className="shrink-0">
                    {notif.is_read ? (
                      <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#062b42]/55 px-2.5 py-1">
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>Read</span>
                      </span>
                    ) : (
                      <Button
                        variant="secondary"
                        size="xs"
                        loading={markingId === notif.id}
                        loadingText="Marking..."
                        onClick={() => onMarkRead(notif.id)}
                        leftIcon={<Check className="w-3.5 h-3.5" />}
                      >
                        Mark Read
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
};
