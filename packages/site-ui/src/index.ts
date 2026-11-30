// @brand/site-ui (ADR-0025 D4): the site's components, styled only through the tokens' roles.
// `primitives/` hold no brand value (Generic: yes); `chrome/` (TF-UI-03) is product-specific.
export { Button, LinkButton, type ButtonProps, type LinkButtonProps } from './primitives/button';
// Values a server component may use come from modules with no client code (ADR-0025 D1).
export { button, type ButtonVariants } from './primitives/button-styles';
export {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Separator,
  Skeleton,
  SkipLinks,
  alert,
  badge,
  type AlertProps,
  type BadgeProps,
  type SeparatorProps,
  type SkipLink,
} from './primitives/layout';
export {
  Description,
  FieldError,
  Input,
  Label,
  TextArea,
  TextAreaInput,
  TextField,
  type TextAreaProps,
  type TextFieldProps,
} from './primitives/field';
export { Checkbox, Switch, type CheckboxProps, type SwitchProps } from './primitives/checkbox';
export {
  ComboBox,
  Popover,
  Select,
  SelectItem,
  type ComboBoxProps,
  type SelectProps,
} from './primitives/select';
export {
  ConfirmDialog,
  Dialog,
  DialogTrigger,
  Modal,
  type ConfirmDialogProps,
  type DialogProps,
  type ModalProps,
} from './primitives/dialog';
export {
  Accordion,
  AccordionItem,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  type AccordionItemProps,
} from './primitives/tabs';
export {
  ToastProvider,
  useToast,
  type ToastInput,
  type ToastProviderProps,
  type ToastTone,
} from './primitives/toast';
export { TOAST_DURATION_MS } from './primitives/toast-timing';
export { Icon, type IconProps } from './primitives/icon';
export {
  Calendar,
  DatePicker,
  DateRangePicker,
  RangeCalendar,
  TimePicker,
  type DatePickerProps,
  type DateRangePickerProps,
  type TimePickerProps,
} from './primitives/dates';
export { MoneyField, type MoneyFieldProps } from './primitives/money-field';
export { paiseToRupees, rupeesToPaise } from './primitives/paise';
export { Money, type MoneyProps } from './primitives/money';
export {
  Pagination,
  pageWindow,
  type PaginationLabels,
  type PaginationProps,
} from './primitives/pagination';
export { cn } from './primitives/cn';
export { Carousel, type CarouselLabels, type CarouselProps } from './primitives/carousel';
export {
  DataTable,
  type DataTableColumn,
  type DataTableProps,
  type DataTableSort,
} from './primitives/data-table';
export {
  RichTextEditor,
  type RichTextEditorLabels,
  type RichTextEditorProps,
} from './primitives/rich-text-editor';
export {
  allowedFormat,
  cleanStoredState,
  type RichTextFormatting,
} from './primitives/rich-text-state';

// The chrome (TF-UI-03, re-skinned in TB-02): product-specific. The header, frame, navigation bar, bottom
// bar, footer and `activeNavId` come from modules with no client code; the menus and the console
// layout are client components.
export {
  NavBadge,
  navName,
  PlainLink,
  activeNavId,
  type ChromeLinkComponent,
  type ChromeLinkProps,
  type ChromeNavItem,
} from './chrome/nav';
export {
  MenuDisclosure,
  SearchBar,
  SiteFrame,
  SiteHeader,
  type MenuDisclosureProps,
  type SearchBarProps,
  type SiteFrameProps,
  type SiteHeaderProps,
} from './chrome/site-header';
export { SiteFooter, type FooterColumn, type SiteFooterProps } from './chrome/site-footer';
export {
  MobileBottomBar,
  SiteNav,
  type MobileBottomBarProps,
  type SiteNavProps,
} from './chrome/site-nav';
export {
  FloatingAction,
  ProfileMenu,
  type ChromeMenuItem,
  type FloatingActionProps,
  type ProfileMenuProps,
} from './chrome/menus';
export {
  ConsoleLayout,
  ConsoleSidebar,
  type ConsoleLayoutProps,
  type ConsoleNavSection,
  type ConsoleSidebarProps,
} from './chrome/console';

// Page building blocks (TF-UI-11, shared in TF-UI-20): server components and class names with no
// client code, for the customer area and Pro. Generic: yes.
export {
  Actions,
  Bullets,
  CHOICE_INPUT,
  CHOICE_PILL,
  Disclosure,
  EmptyState,
  Facts,
  LegacyPanel,
  Muted,
  Page,
  PageHead,
  Panel,
  RecordList,
  Steps,
  ListCard,
  Surface,
  TABLE,
  TableBox,
  Thread,
  ThreadMessage,
  ViewSwitch,
  type PanelProps,
  type RecordRow,
  type StepItem,
} from './page/blocks';
export {
  CHECK,
  CHECK_BOX,
  CONTROL,
  FIELD,
  FIELDSET,
  FIELD_ERROR,
  FILE_CONTROL,
  HINT,
  LEGEND,
  TEXT_LINK,
  cta,
  type CtaTone,
} from './page/controls';
