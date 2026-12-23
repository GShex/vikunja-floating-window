export type ViewMode = 'month' | 'week' | 'today';
export type WeatherProviderId = 'tencent' | 'nmc' | 'itboy' | 'meizu' | 'open_meteo';
export type TaskColorMode = 'project' | 'unified';
export type ProjectColorSyncMode = 'one_way' | 'two_way';

export interface WidgetThemeConfig {
  tintColor: string;
  tintOpacity: number;
  textColor: string;
  textShadow: boolean;
  gridLineOpacity: number;
  accentColor: string;
  taskBarOpacity: number;
  fontScale: number;
  blurIntensity: number;
  dateFontSize: number;
  taskFontSize: number;
  defaultTaskColor: string;
  taskColorMode?: TaskColorMode;
  restBadgeColor: string;
  workBadgeColor: string;
  taskTextOpacity: number;
  taskTextColor: string;
  calendarFontFamily?: string;
  taskFontFamily?: string;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WidgetInstanceConfig {
  id: string;
  viewMode: ViewMode;
  bounds: WindowBounds;
  pinnedToDesktop: boolean;
  selectedProjectIds: number[] | 'ALL';
  defaultCreateProjectId: number | null;
  showCompleted: boolean;
  showChineseCalendar: boolean;
  showWeather?: boolean;
  useGlobalTheme: boolean;
  customTheme?: Partial<WidgetThemeConfig> | null;
  visible: boolean;
  edgeHideEnabled?: boolean;
  snapGroupId?: string | null;
  taskBarHeight?: number | null;
  taskBarHeightAuto?: boolean;
  customProjectColors?: Record<string, string> | null;
  customUnifiedProjectColors?: Record<string, string> | null;
}

export interface CustomThemePreset {
  id: string;
  name: string;
  theme: WidgetThemeConfig;
}

export interface WeatherConfig {
  enabled: boolean;
  provider?: WeatherProviderId;
  autoLocate: boolean;
  stationCode: string;
  provinceCode: string;
  cityName: string;
  provinceName?: string;
  parentCityName?: string;
  districtShort?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export const DEFAULT_WEATHER_CONFIG: WeatherConfig = {
  enabled: true,
  provider: 'tencent',
  autoLocate: true,
  stationCode: '',
  provinceCode: '',
  cityName: '',
  provinceName: '',
  parentCityName: '',
  districtShort: '',
  latitude: null,
  longitude: null,
};

export type DockEdge = 'left' | 'right' | 'top' | 'bottom';
export type EdgeHideSuppressMode = 'none' | 'fullscreen' | 'maximized';
export type WeekStartDay = 'monday' | 'sunday';
export type ReminderDeliveryMode = 'floating_popup' | 'system' | 'both';
export type ReminderPopupPosition = 'bottom_right' | 'top_right' | 'center';

export interface NotificationConfig {
  enabled: boolean;
  deliveryMode: ReminderDeliveryMode;
  popupPosition: ReminderPopupPosition;
  autoDismissSec: number;
  showDismissProgressBar?: boolean;
  soundEnabled: boolean;
  notifyOnDueWithoutReminder: boolean;
  dueWithoutReminderTime?: string;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  defaultSnoozeMinutes: number;
}

export const DEFAULT_NOTIFICATION_CONFIG: NotificationConfig = {
  enabled: true,
  deliveryMode: 'floating_popup',
  popupPosition: 'bottom_right',
  autoDismissSec: 0,
  showDismissProgressBar: true,
  soundEnabled: true,
  notifyOnDueWithoutReminder: false,
  dueWithoutReminderTime: '09:00',
  quietHoursEnabled: false,
  quietHoursStart: '23:00',
  quietHoursEnd: '08:00',
  defaultSnoozeMinutes: 10,
};

export interface ReminderAlertPayload {
  alertKey: string;
  taskId: number;
  title: string;
  projectId: number;
  projectTitle: string;
  dueText: string;
  triggerLabel: string;
  isTest: boolean;
  firedAt: number;
}

export interface DockStatePayload {
  widgetId: string;
  edge: DockEdge | null;
  collapsed: boolean;
  hideBar?: boolean;
}

export interface GeneralConfig {
  edgeHideEnabled: boolean;
  edgePeekWidth: number;
  edgeHideDelayMs: number;
  edgeHideOnOutsideClick?: boolean;
  edgeHideSuppressInFullscreen?: boolean;
  edgeHideSuppressMode?: EdgeHideSuppressMode;
  magneticSnapEnabled: boolean;
  magneticSnapThreshold: number;
  magneticSnapGap: number;
  defaultDueTime: string;
  defaultPriority: number;
  createTriggerMode: 'click_selected' | 'double_click';
  quickAddOpenDetails?: boolean;
  weekStartDay?: WeekStartDay;
  monthWeekStartDay?: WeekStartDay;
  projectColorSyncMode?: ProjectColorSyncMode;
  showCommonFestivals?: boolean;
  releaseIdleAuxWindows?: boolean;
  autoCheckUpdates?: boolean;
}

export const DEFAULT_GENERAL_CONFIG: GeneralConfig = {
  edgeHideEnabled: true,
  edgePeekWidth: 6,
  edgeHideDelayMs: 300,
  edgeHideOnOutsideClick: true,
  edgeHideSuppressInFullscreen: true,
  edgeHideSuppressMode: 'fullscreen',
  magneticSnapEnabled: true,
  magneticSnapThreshold: 14,
  magneticSnapGap: 6,
  defaultDueTime: '',
  defaultPriority: 0,
  createTriggerMode: 'click_selected',
  quickAddOpenDetails: false,
  weekStartDay: 'monday',
  monthWeekStartDay: 'monday',
  projectColorSyncMode: 'one_way',
  showCommonFestivals: false,
  releaseIdleAuxWindows: false,
  autoCheckUpdates: true,
};

export function getWidgetDisplayLabel(
  target: WidgetInstanceConfig,
  allWidgets: WidgetInstanceConfig[],
): string {
  const modeLabel =
    target.viewMode === 'month' ? '月视图' : target.viewMode === 'week' ? '周视图' : '今日视图';
  const sameMode = allWidgets.filter((w) => w.viewMode === target.viewMode);
  if (sameMode.length <= 1) return modeLabel;
  const idx = sameMode.findIndex((w) => w.id === target.id);
  return `${modeLabel} #${idx + 1}`;
}

export interface PersistedLayoutState {
  globalTheme: WidgetThemeConfig;
  widgets: WidgetInstanceConfig[];
  customPresets?: CustomThemePreset[];
  defaultReminderOffsets?: number[];
  editorWidth?: number;
  editorHeight?: number;
  editorTitleWrap?: boolean;
  weatherConfig?: WeatherConfig;
  generalConfig?: GeneralConfig;
  notificationConfig?: NotificationConfig;
  projectColors?: Record<string, string>;
  unifiedProjectColors?: Record<string, string>;
}

export const DEFAULT_THEME: WidgetThemeConfig = {
  tintColor: '#0d1410',
  tintOpacity: 12,
  textColor: '#FFFFFF',
  textShadow: true,
  gridLineOpacity: 16,
  accentColor: '#F4C2D7',
  taskBarOpacity: 78,
  fontScale: 100,
  blurIntensity: 0,
  dateFontSize: 12,
  taskFontSize: 11,
  defaultTaskColor: '#F4C2D7',
  taskColorMode: 'project',
  restBadgeColor: '#F8FAFC',
  workBadgeColor: '#FCD34D',
  taskTextOpacity: 100,
  taskTextColor: '',
  calendarFontFamily: '',
  taskFontFamily: '',
};

export interface ThemePreset {
  id: string;
  name: string;
  description: string;
  theme: WidgetThemeConfig;
}

export function formatThemePresetSummary(
  theme: Pick<WidgetThemeConfig, 'tintOpacity' | 'blurIntensity'>,
): string {
  const opacity = Math.max(0, Math.min(100, Math.round(theme.tintOpacity ?? 0)));
  const blur = Math.max(0, Math.min(100, Math.round(theme.blurIntensity ?? 0)));
  const mode = opacity <= 0 ? '透明' : opacity >= 100 ? '不透明' : '半透明';
  return `${mode} · ${opacity}%透明度 · ${blur}%模糊度`;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'bamboo-minimal',
    name: '竹林清风柔粉',
    description: '半透明 · 12%透明度 · 0%模糊度',
    theme: {
      ...DEFAULT_THEME,
      tintColor: '#0d1410',
      tintOpacity: 12,
      textColor: '#FFFFFF',
      textShadow: true,
      gridLineOpacity: 16,
      accentColor: '#F4C2D7',
      defaultTaskColor: '#F4C2D7',
  taskColorMode: 'project',
      taskBarOpacity: 78,
      blurIntensity: 0,
    },
  },
  {
    id: 'pure-sticker',
    name: '无界纯透冰蓝',
    description: '透明 · 0%透明度 · 0%模糊度',
    theme: {
      ...DEFAULT_THEME,
      tintColor: '#000000',
      tintOpacity: 0,
      textColor: '#FFFFFF',
      textShadow: true,
      gridLineOpacity: 18,
      accentColor: '#7DD3FC',
      defaultTaskColor: '#A8D8EA',
      taskBarOpacity: 82,
      blurIntensity: 0,
    },
  },
  {
    id: 'soft-gaussian',
    name: '清透薄荷柔雾',
    description: '半透明 · 22%透明度 · 32%模糊度',
    theme: {
      ...DEFAULT_THEME,
      tintColor: '#0f172a',
      tintOpacity: 22,
      textColor: '#F8FAFC',
      textShadow: true,
      gridLineOpacity: 15,
      accentColor: '#6EE7B7',
      defaultTaskColor: '#B8E0D2',
      taskBarOpacity: 80,
      blurIntensity: 32,
    },
  },
  {
    id: 'dark-acrylic',
    name: '深邃暗夜冰蓝',
    description: '半透明 · 48%透明度 · 68%模糊度',
    theme: {
      ...DEFAULT_THEME,
      tintColor: '#141418',
      tintOpacity: 48,
      textColor: '#F8FAFC',
      textShadow: true,
      gridLineOpacity: 14,
      accentColor: '#93C5FD',
      defaultTaskColor: '#93C5FD',
      taskBarOpacity: 84,
      blurIntensity: 68,
    },
  },
  {
    id: 'frost-light',
    name: '晨雾霜白玫粉',
    description: '半透明 · 58%透明度 · 72%模糊度',
    theme: {
      ...DEFAULT_THEME,
      tintColor: '#F5F7FA',
      tintOpacity: 58,
      textColor: '#1E293B',
      textShadow: false,
      gridLineOpacity: 22,
      accentColor: '#EC4899',
      defaultTaskColor: '#F4C2D7',
  taskColorMode: 'project',
      taskBarOpacity: 86,
      blurIntensity: 72,
    },
  },
  {
    id: 'amber-sunset',
    name: '落日琥珀暖阳',
    description: '半透明 · 32%透明度 · 24%模糊度',
    theme: {
      ...DEFAULT_THEME,
      tintColor: '#1c1512',
      tintOpacity: 32,
      textColor: '#FFFBEB',
      textShadow: true,
      gridLineOpacity: 16,
      accentColor: '#FBBF24',
      defaultTaskColor: '#FFD6A5',
      taskBarOpacity: 80,
      blurIntensity: 24,
    },
  },
  {
    id: 'nebula-violet',
    name: '星云紫境微光',
    description: '半透明 · 44%透明度 · 62%模糊度',
    theme: {
      ...DEFAULT_THEME,
      tintColor: '#1a1026',
      tintOpacity: 44,
      textColor: '#F5F3FF',
      textShadow: true,
      gridLineOpacity: 15,
      accentColor: '#C4B5FD',
      defaultTaskColor: '#D8B4F8',
      taskBarOpacity: 82,
      blurIntensity: 62,
    },
  },
  {
    id: 'ink-pine',
    name: '松烟墨韵翠影',
    description: '半透明 · 36%透明度 · 18%模糊度',
    theme: {
      ...DEFAULT_THEME,
      tintColor: '#0c1816',
      tintOpacity: 36,
      textColor: '#ECFDF5',
      textShadow: true,
      gridLineOpacity: 16,
      accentColor: '#34D399',
      defaultTaskColor: '#6EE7B7',
      taskBarOpacity: 80,
      blurIntensity: 18,
    },
  },
];

export const ACCENT_SWATCHES: { label: string; hex: string }[] = [
  { label: '柔粉', hex: '#F4C2D7' },
  { label: '冰川蓝', hex: '#7DD3FC' },
  { label: '薄荷绿', hex: '#6EE7B7' },
  { label: '琥珀金', hex: '#FBBF24' },
  { label: '薰衣草', hex: '#C4B5FD' },
  { label: '珊瑚红', hex: '#FDA4AF' },
  { label: '青柠绿', hex: '#BEF264' },
  { label: '极简白', hex: '#FFFFFF' },
];

export function resolveEffectiveTheme(
  globalTheme: WidgetThemeConfig,
  widget?: WidgetInstanceConfig | null,
): WidgetThemeConfig {
  const merged =
    !widget || widget.useGlobalTheme || !widget.customTheme
      ? globalTheme
      : {
          ...globalTheme,
          ...widget.customTheme,
        };
  return {
    ...DEFAULT_THEME,
    ...merged,
    blurIntensity: merged.blurIntensity ?? DEFAULT_THEME.blurIntensity,
    dateFontSize: merged.dateFontSize || DEFAULT_THEME.dateFontSize,
    taskFontSize: merged.taskFontSize || DEFAULT_THEME.taskFontSize,
    defaultTaskColor:
      merged.defaultTaskColor || merged.accentColor || DEFAULT_THEME.defaultTaskColor,
    taskColorMode: merged.taskColorMode === 'unified' ? 'unified' : 'project',
    restBadgeColor: merged.restBadgeColor || DEFAULT_THEME.restBadgeColor,
    workBadgeColor: merged.workBadgeColor || DEFAULT_THEME.workBadgeColor,
    taskTextOpacity: merged.taskTextOpacity ?? DEFAULT_THEME.taskTextOpacity,
    taskTextColor: merged.taskTextColor ?? DEFAULT_THEME.taskTextColor,
  };
}

export function resolveScopedProjectColors(
  layout: Pick<PersistedLayoutState, 'projectColors' | 'unifiedProjectColors'>,
  widget: WidgetInstanceConfig | null | undefined,
  taskColorMode: TaskColorMode,
  syncMode: ProjectColorSyncMode,
): Record<string, string> {
  if (taskColorMode === 'project') {
    if (syncMode === 'two_way') return {};
    if (widget && !widget.useGlobalTheme) {
      return widget.customProjectColors || {};
    }
    return layout.projectColors || {};
  }
  if (widget && !widget.useGlobalTheme) {
    return widget.customUnifiedProjectColors || {};
  }
  return layout.unifiedProjectColors || {};
}
