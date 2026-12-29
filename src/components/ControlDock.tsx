import React from 'react';
import { ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import {
  computePerceivedHex,
  describePerceivedColor,
  getColorName,
  getLightSpectrumCode,
  isLightHexBright,
  LIGHT_PRESETS,
  OBJECT_META,
  OBJECT_PRESETS,
  type ColorPreset,
  type ObjectId,
} from '../scene/colorPhysics';

interface ControlDockProps {
  lightColor: string;
  lightIntensity: number;
  colors: Record<ObjectId, string>;
  selectedObject: ObjectId | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onLightColorChange: (hex: string) => void;
  onLightIntensityChange: (value: number) => void;
  onObjectColorChange: (id: ObjectId, hex: string) => void;
  onSelectObject: (id: ObjectId | null) => void;
  onResetAll: () => void;
}

const OBJECT_ORDER: ObjectId[] = ['sphere', 'pyramid', 'cube'];

function ColorSwatchRow({
  presets,
  value,
  onChange,
  labelPrefix,
}: {
  presets: ColorPreset[];
  value: string;
  onChange: (hex: string) => void;
  labelPrefix: string;
}) {
  const activeLower = value.toLowerCase();

  return (
    <div className="flex items-center gap-1 flex-wrap">
      {presets.map((preset) => {
        const isSelected = activeLower === preset.hex.toLowerCase();
        const isDarkSwatch = !isLightHexBright(preset.hex) && preset.hex.toLowerCase() === '#000000';
        return (
          <button
            key={preset.id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange(preset.hex);
            }}
            aria-label={`${labelPrefix}: ${preset.name}`}
            aria-pressed={isSelected}
            title={preset.name}
            className={`w-6 h-6 rounded-md transition-transform duration-150 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
              isSelected
                ? 'scale-110 ring-2 ring-white ring-offset-1 ring-offset-[#12141a]'
                : isDarkSwatch
                  ? 'border border-white/35 hover:border-white/70'
                  : 'border border-white/15 hover:scale-105 hover:border-white/50'
            }`}
            style={{ backgroundColor: preset.hex }}
          />
        );
      })}
    </div>
  );
}

export function ControlDock({
  lightColor,
  lightIntensity,
  colors,
  selectedObject,
  collapsed,
  onToggleCollapse,
  onLightColorChange,
  onLightIntensityChange,
  onObjectColorChange,
  onSelectObject,
  onResetAll,
}: ControlDockProps) {
  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(1160px,96vw)] flex flex-col items-center pointer-events-none">
      {/* Top toggle row */}
      <div className="flex items-center gap-2 mb-2 pointer-events-auto">
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={!collapsed}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#111319]/95 border border-white/12 text-xs font-medium text-zinc-200 hover:text-white hover:border-white/25 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span>{collapsed ? 'Mostrar controles' : 'Ocultar controles'}</span>
        </button>
      </div>

      {/* Collapsible Dock Body */}
      <div
        className={`w-full rounded-xl bg-[#101218]/95 border border-white/12 shadow-[0_18px_48px_rgba(0,0,0,0.65)] overflow-hidden transition-[transform,opacity] duration-200 ease-out pointer-events-auto ${
          collapsed
            ? 'opacity-0 translate-y-6 pointer-events-none h-0 border-0 shadow-none'
            : 'opacity-100 translate-y-0'
        }`}
        aria-hidden={collapsed}
      >
        {/* 4 Equal Horizontal Control Columns */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/10">
          {/* Light Control */}
          <div className="p-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-1.5 min-w-0">
                <span className="text-xs font-semibold text-white tracking-wide whitespace-nowrap">
                  Luz
                </span>
                <span className="text-[11px] text-zinc-400 truncate">
                  {getColorName(lightColor, LIGHT_PRESETS)}{' '}
                  <span className="font-mono text-zinc-500">({getLightSpectrumCode(lightColor)})</span>
                </span>
              </div>
              <button
                type="button"
                onClick={onResetAll}
                title="Restaurar cores e câmera"
                className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Restaurar</span>
              </button>
            </div>
            <ColorSwatchRow
              presets={LIGHT_PRESETS}
              value={lightColor}
              onChange={onLightColorChange}
              labelPrefix="Luz"
            />
            <div className="flex items-center gap-2.5 pt-0.5">
              <label htmlFor="light-intensity" className="text-[11px] text-zinc-400 whitespace-nowrap shrink-0">
                Intensidade
              </label>
              <input
                id="light-intensity"
                type="range"
                min={0.1}
                max={1.4}
                step={0.05}
                value={lightIntensity}
                onChange={(e) => onLightIntensityChange(Number(e.target.value))}
                className="w-full h-1 accent-white bg-white/15 rounded-full cursor-pointer"
              />
              <span className="text-[11px] font-mono tabular-nums text-zinc-300 w-9 text-right shrink-0">
                {Math.round(lightIntensity * 100)}%
              </span>
            </div>
          </div>

          {/* 3 Separate Object Columns (Pure Pigments Only) */}
          {OBJECT_ORDER.map((id) => {
            const isActive = selectedObject === id;
            const pigmentHex = colors[id];
            const perceivedHex = computePerceivedHex(lightColor, pigmentHex, lightIntensity);
            const perceivedLabel = describePerceivedColor(perceivedHex);

            return (
              <div
                key={id}
                onClick={() => onSelectObject(isActive ? null : id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectObject(isActive ? null : id);
                  }
                }}
                className={`p-3.5 flex flex-col gap-2.5 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60 ${
                  isActive ? 'bg-white/[0.06]' : 'hover:bg-white/[0.025]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white tracking-wide whitespace-nowrap">
                    {OBJECT_META[id].label}
                  </span>
                  <span className="text-[11px] text-zinc-400 truncate">
                    {getColorName(pigmentHex, OBJECT_PRESETS)}
                  </span>
                </div>

                <ColorSwatchRow
                  presets={OBJECT_PRESETS}
                  value={pigmentHex}
                  onChange={(hex) => onObjectColorChange(id, hex)}
                  labelPrefix={OBJECT_META[id].label}
                />

                <div className="flex items-center gap-1.5 text-[11px] text-zinc-400 pt-0.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-2.5 h-2.5 rounded-sm border border-white/25 shrink-0"
                    style={{ backgroundColor: perceivedHex }}
                  />
                  <span className="truncate">
                    Visto: <span className="text-zinc-200">{perceivedLabel}</span>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
