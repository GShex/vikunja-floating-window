import React, { useEffect, useMemo, useState } from 'react';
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
  config: WeatherConfig;
  onUpdateConfig: (next: WeatherConfig) => void;
  onHideWidgetWeather?: () => void;
  onClose: () => void;
}

export const WeatherPopover: React.FC<WeatherPopoverProps> = ({
  config,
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

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="widget-glass-popover widget-scroll absolute right-0 top-9 z-50 max-h-[calc(100vh-44px)] w-72 overflow-y-auto rounded-xl p-3 text-xs"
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
