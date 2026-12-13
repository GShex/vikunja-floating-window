import React, { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { LocateFixed, MapPin, RefreshCw, X } from 'lucide-react';
import { WeatherConfig, WeatherProviderId } from '../../types/widget';
import {
  WEATHER_PROVIDER_PRESETS,
  WeatherCity,
  WeatherProvince,
  fetchWeatherCitiesByProvince,
  fetchWeatherProvinces,
  refreshWeather,
  renderWeatherIcon,
  useWeatherStore,
} from '../../services/weatherService';

interface WeatherPopoverProps {
  standaloneWindow?: boolean;
  config: WeatherConfig;
  className?: string;
  onUpdateConfig: (next: WeatherConfig) => void;
  onHideWidgetWeather?: () => void;
  onClose: () => void;
}

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export const WeatherPopover: React.FC<WeatherPopoverProps> = ({
  standaloneWindow = false,
  config,
  className = '',
  onUpdateConfig,
  onHideWidgetWeather,
  onClose,
}) => {
  const weather = useWeatherStore((s) => s.weather);
  const loading = useWeatherStore((s) => s.loading);
  const error = useWeatherStore((s) => s.error);
  const provinces = useWeatherStore((s) => s.provinces);
  const citiesMap = useWeatherStore((s) => s.citiesByProvince);

  const [selectedProvince, setSelectedProvince] = useState(config.provinceCode || '');
  const [cities, setCities] = useState<WeatherCity[]>([]);
  const [citySearch, setCitySearch] = useState('');

  useEffect(() => {
    if (config.provinceCode) {
      setSelectedProvince(config.provinceCode);
    }
  }, [config.provinceCode]);

  useEffect(() => {
    if (!config.autoLocate) {
      fetchWeatherProvinces()
        .then((list: WeatherProvince[]) => {
          if (!selectedProvince && list.length > 0) {
            setSelectedProvince(list[0].code);
          }
        })
        .catch(() => {});
    }
  }, [config.autoLocate, selectedProvince]);

  useEffect(() => {
    if (!config.autoLocate && selectedProvince) {
      fetchWeatherCitiesByProvince(selectedProvince)
        .then(setCities)
        .catch(() => {});
    }
  }, [config.autoLocate, selectedProvince]);

  const filteredCities = useMemo(() => {
    const list = cities.length > 0 ? cities : citiesMap[selectedProvince] || [];
    const q = citySearch.trim();
    if (!q) return list;
    return list.filter((c) => c.city.includes(q) || c.province.includes(q));
  }, [cities, citiesMap, selectedProvince, citySearch]);

  const sevenDayForecasts = useMemo(() => {
    const raw = weather?.forecasts;
    if (!raw) return [];
    const all = Object.values(raw)
      .filter((item) => item && typeof item.dateKey === 'string' && item.dateKey.length >= 10)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    const todayKey = dayjs().format('YYYY-MM-DD');
    const upcoming = all.filter((item) => item.dateKey >= todayKey).slice(0, 7);
    return upcoming.length > 0 ? upcoming : all.slice(-7);
  }, [weather?.forecasts]);

  return (
    <div
      data-no-drag="true"
      data-header-popover="true"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={
        standaloneWindow
          ? `w-full cursor-default p-3 text-xs select-none ${className}`
          : `widget-glass-popover widget-scroll-hairline absolute right-0 top-9 z-50 max-h-[calc(100vh-44px)] w-[296px] max-w-[calc(100vw-24px)] cursor-default overflow-y-auto rounded-xl p-3 text-xs ${className}`
      }
    >
      <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5">
        <div className="flex items-center gap-1.5 font-medium text-slate-100">
          {weather ? renderWeatherIcon(weather.liveText, 'h-4 w-4') : null}
          <span>{weather ? `${weather.cityName} · ${weather.liveText}` : '桌面天气'}</span>
          {weather?.liveTemp !== null && weather?.liveTemp !== undefined && (
            <span className="font-mono font-semibold accent-text">{weather.liveTemp}°C</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => refreshWeather(config, true).catch(() => {})}
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
            title="立即刷新天气"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {weather && (
        <div className="mb-2.5 space-y-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-[11px] text-slate-300">
          <div className="flex items-center justify-between">
            <span>
              {weather.feelsLike !== null ? `体感 ${weather.feelsLike}°C` : '实况监测'}
              {weather.humidity !== null ? ` · 湿度 ${weather.humidity}%` : ''}
            </span>
          </div>
          {(weather.windDirect || weather.windPower) && (
            <div className="text-[10.5px] text-slate-400">
              风向风力：{weather.windDirect} {weather.windPower}
            </div>
          )}
          {weather.alertText && (
            <div className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200">
              预警：{weather.alertText}
            </div>
          )}
        </div>
      )}

      {sevenDayForecasts.length > 0 && (
        <div className="mb-2.5 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5">
          <div className="mb-1 flex items-center justify-between px-1">
            <span className="text-[10.5px] font-medium text-slate-300">
              近 {sevenDayForecasts.length} 天天气
            </span>
            {weather?.sourceName && (
              <span className="text-[10px] text-slate-500">{weather.sourceName}</span>
            )}
          </div>
          <div className="space-y-0.5">
            {sevenDayForecasts.map((fc) => {
              const d = dayjs(fc.dateKey).startOf('day');
              const diff = d.diff(dayjs().startOf('day'), 'day');
              const dayLabel = diff === 0 ? '今天' : diff === 1 ? '明天' : WEEKDAY_LABELS[d.day()];
              const shortDate = d.format('MM.DD');
              const low = fc.lowTemp;
              const high = fc.highTemp;
              const tempRange =
                low !== null && high !== null
                  ? low === high
                    ? `${high}°`
                    : `${low}° ~ ${high}°`
                  : high !== null
                    ? `${high}°`
                    : low !== null
                      ? `${low}°`
                      : '--';
              return (
                <div
                  key={fc.dateKey}
                  className={`flex items-center justify-between gap-2 rounded px-1.5 py-1 text-[11px] ${
                    diff === 0 ? 'bg-white/[0.07] font-medium text-white' : 'text-slate-200'
                  }`}
                >
                  <div className="flex w-[76px] shrink-0 items-center gap-1.5">
                    <span className={diff === 0 ? 'accent-text font-semibold' : 'text-slate-200'}>
                      {dayLabel}
                    </span>
                    <span className="text-[10px] text-slate-400">{shortDate}</span>
                  </div>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {renderWeatherIcon(fc.dayText || fc.text, 'h-3.5 w-3.5 shrink-0')}
                    <span className="truncate text-[10.5px] text-slate-300" title={fc.text}>
                      {fc.text}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-slate-200">
                    {tempRange}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <div className="mb-2 rounded bg-rose-500/15 px-2 py-1 text-[10.5px] text-rose-200">
          天气更新异常：{error}
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="shrink-0 text-[11px] text-slate-300">数据源</span>
          <select
            value={config.provider || 'nmc'}
            onChange={(e) => {
              const next: WeatherConfig = {
                ...config,
                provider: e.target.value as WeatherProviderId,
              };
              onUpdateConfig(next);
              refreshWeather(next, true).catch(() => {});
            }}
            className="flex-1 rounded border border-white/15 bg-slate-900/90 px-2 py-1 text-[11px] text-white outline-none"
          >
            {WEATHER_PROVIDER_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/5 p-1">
          <button
            type="button"
            onClick={() => {
              const next: WeatherConfig = { ...config, autoLocate: true };
              onUpdateConfig(next);
              refreshWeather(next, true).catch(() => {});
            }}
            className={`flex items-center justify-center gap-1 rounded border py-1 text-[11px] transition ${
              config.autoLocate
                ? 'accent-soft-active font-medium'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <LocateFixed className="h-3 w-3" /> 自动定位
          </button>
          <button
            type="button"
            onClick={() => {
              const next: WeatherConfig = { ...config, autoLocate: false };
              onUpdateConfig(next);
            }}
            className={`flex items-center justify-center gap-1 rounded border py-1 text-[11px] transition ${
              !config.autoLocate
                ? 'accent-soft-active font-medium'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <MapPin className="h-3 w-3" /> 手动选择
          </button>
        </div>

        {!config.autoLocate && (
          <div className="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-2">
            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={selectedProvince}
                onChange={(e) => setSelectedProvince(e.target.value)}
                className="rounded border border-white/15 bg-slate-900/90 px-2 py-1 text-[11px] text-white outline-none"
              >
                <option value="">选择省/直辖市</option>
                {provinces.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={citySearch}
                onChange={(e) => setCitySearch(e.target.value)}
                placeholder="筛选城市..."
                className="rounded border border-white/15 bg-slate-900/80 px-2 py-1 text-[11px] text-white outline-none"
              />
            </div>

            <select
              value={config.stationCode}
              onChange={(e) => {
                const city = filteredCities.find((c) => c.code === e.target.value);
                if (!city) return;
                const next: WeatherConfig = {
                  ...config,
                  autoLocate: false,
                  provinceCode: selectedProvince,
                  stationCode: city.code,
                  cityName: city.city,
                };
                onUpdateConfig(next);
                refreshWeather(next, true).catch(() => {});
              }}
              className="w-full rounded border border-white/15 bg-slate-900/90 px-2 py-1 text-[11px] text-white outline-none"
            >
              <option value="">请选择城市/区县</option>
              {filteredCities.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.city}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex items-center justify-end pt-0.5 text-[10.5px] text-slate-400">
          <button
            type="button"
            onClick={() => {
              if (onHideWidgetWeather) {
                onHideWidgetWeather();
              } else {
                onUpdateConfig({ ...config, enabled: false });
              }
              onClose();
            }}
            className="rounded bg-white/10 px-2 py-0.5 text-slate-200 hover:bg-white/20"
          >
            在当前视图隐藏
          </button>
        </div>
      </div>
    </div>
  );
};
