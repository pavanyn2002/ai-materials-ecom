// @brand/ui: the shared component library (plan R0-01). Apps import the styles once:
// `@brand/tokens/tokens.css` then `@brand/ui/styles.css`, and wrap the app in `.ui-root`.
export {
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
  Table,
  TableScroll,
  type CardProps,
  type Column,
  type ErrorStateProps,
  type SkeletonProps,
  type StateProps,
  type TableProps,
} from './components/layout';
// A plain module, so server components may call it too.
export { cx } from './components/class-names';
export {
  AiDraftNote,
  Badge,
  Button,
  Input,
  Select,
  SlaBadge,
  type AiDraftNoteProps,
  type BadgeProps,
  type ButtonProps,
  type InputProps,
  type SelectOption,
  type SelectProps,
  type SlaState,
  type Tone,
} from './components/primitives';
export { ToastProvider, useToast, type ToastInput } from './components/toast';
// The installable apps (docs/design/pwa.md §6): web push on this device, the person's devices,
// the install prompt and the in-app camera.
export {
  CameraCapture,
  CAMERA_MAX_SIDE,
  CAMERA_TEXT,
  frameSize,
  type CameraCaptureProps,
  type CameraText,
} from './components/camera-capture';
export {
  InstallPrompt,
  INSTALL_SNOOZE_DAYS,
  INSTALL_TEXT,
  type InstallPromptProps,
  type InstallText,
} from './components/install-prompt';
export {
  DEVICES_TEXT,
  PushDeviceList,
  type DevicesText,
  type PushDevice,
  type PushDeviceApp,
  type PushDeviceListProps,
} from './components/push-devices';
// The in-app notification centre (communications.md §7.1, TP-17): the inbox, the unread badge
// and the rules the apps' pages share.
export {
  INBOX_PAGE,
  INBOX_TEXT,
  inboxCursor,
  inboxTarget,
  inboxTime,
  NotificationInbox,
  NOTIFICATION_ID,
  olderInboxHref,
  UnreadBadge,
  UNREAD_SHOWN_MAX,
  type InboxApp,
  type InboxItem,
  type InboxLink,
  type InboxLinkApp,
  type InboxText,
  type NotificationInboxProps,
} from './components/notification-inbox';
export {
  PUSH_TEXT,
  PushSwitch,
  type PushState,
  type PushSwitchProps,
  type PushText,
} from './components/push-switch';
export {
  deviceLabel,
  endpointHash,
  isIos,
  isIosSafari,
  keyBytes,
  pushEnvironment,
  subscriptionBody,
  type PushEnvironment,
  type PushWindow,
  type SubscriptionBody,
} from './pwa/push';
// Staging's banner (adaptability.md §10.4).
export {
  EnvironmentBanner,
  showsEnvironmentBanner,
  type AppEnvironment,
  type EnvironmentBannerProps,
} from './components/environment-banner';
