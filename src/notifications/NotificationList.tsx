import { ChevronRight } from 'lucide-react'
import { formatNotificationTime, notificationBadge, notificationRoute } from '../api/notifications'
import type { NotificationsController } from '../api/useNotifications'
import type { ViewProps } from '../model'

export default function NotificationList({
  notifications,
  notices,
  go,
}: { notifications: NotificationsController } & Pick<ViewProps, 'go' | 'notices'>) {
  return (
    <>
      <div className="bp-notif-bar">
        <label className="bp-notif-filter">
          <input
            type="checkbox"
            checked={notifications.unreadOnly}
            onChange={notifications.toggleUnreadOnly}
          />
          <span>안 읽은 알림만</span>
        </label>
        <button
          type="button"
          className="bp-notif-all"
          disabled={notifications.unreadCount === 0 || notifications.markingAll}
          onClick={() => void notifications.markAllRead()}
        >
          {notifications.markingAll ? '처리 중…' : '모두 읽음'}
        </button>
      </div>
      {notifications.error && (
        <p className="bp-notif-error" role="alert">
          {notifications.error}
        </p>
      )}
      {notifications.loading ? (
        <p>알림을 불러오고 있습니다.</p>
      ) : !notifications.items.length ? (
        <p>
          {notifications.unreadOnly ? '안 읽은 알림이 없습니다.' : '아직 도착한 알림이 없습니다.'}
        </p>
      ) : (
        <div className="bp-notif-list">
          {notifications.items.map((item) => {
            const badge = notificationBadge(item.type)
            return (
              <button
                key={item.id}
                type="button"
                className={`bp-result bp-notif-item${item.read ? '' : ' bp-notif-unread'}`}
                onClick={() => {
                  void notifications.markRead(item.id)
                  go(notificationRoute(item, notices))
                }}
              >
                <span className="bp-notif-content">
                  <span className="bp-notif-head">
                    <span className={`bp-notif-tag bp-notif-tag--${badge.tone}`}>
                      {badge.label}
                    </span>
                    <span className="bp-notif-title">{item.title}</span>
                  </span>
                  <small>{item.body}</small>
                  <small className="bp-notif-time">
                    {formatNotificationTime(item.createdAt)}
                  </small>
                </span>
                <ChevronRight size={18} />
              </button>
            )
          })}
          {notifications.nextCursor && (
            <button
              type="button"
              className="bp-notif-more"
              disabled={notifications.loadingMore}
              onClick={() => void notifications.loadMore()}
            >
              {notifications.loadingMore ? '불러오는 중…' : '이전 알림 더 보기'}
            </button>
          )}
        </div>
      )}
    </>
  )
}
