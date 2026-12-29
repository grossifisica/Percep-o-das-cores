import React from 'react';
import { X } from 'lucide-react';
import {
  analyzeReflection,
  getColorName,
  LIGHT_PRESETS,
  OBJECT_META,
  OBJECT_PRESETS,
  SPECTRAL_BAND_META,
  type ObjectId,
  type SpectralBand,
} from '../scene/colorPhysics';

interface ObjectInspectorProps {
  objectId: ObjectId;
  lightColor: string;
  lightIntensity: number;
  pigmentColor: string;
  onClose: () => void;
}

function ChannelList({ items, emptyLabel }: { items: SpectralBand[]; emptyLabel: string }) {
  if (items.length === 0) {
    return <span className="text-xs text-zinc-500">{emptyLabel}</span>;
  }

  return (
    <ul className="space-y-1.5">
      {items.map((name) => {
        const meta = SPECTRAL_BAND_META[name];
        return (
          <li key={name} className="flex items-center gap-2 text-xs text-zinc-100">
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-sm border border-white/25 shrink-0"
              style={{ backgroundColor: meta.hex }}
            />
            <span>{name}</span>
            <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{meta.wavelength}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function ObjectInspector({
  objectId,
  lightColor,
  lightIntensity,
  pigmentColor,
  onClose,
}: ObjectInspectorProps) {
  const analysis = analyzeReflection(lightColor, pigmentColor, lightIntensity);

  return (
    <aside
      aria-label={`Análise óptica: ${OBJECT_META[objectId].label}`}
      className="fixed top-5 right-6 z-20 w-[min(336px,90vw)] rounded-xl bg-[#101218]/95 border border-white/12 shadow-[0_18px_48px_rgba(0,0,0,0.65)] p-4 text-zinc-100"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/10">
        <div>
          <h2 className="text-sm font-semibold text-white tracking-tight">
            {OBJECT_META[objectId].label}
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Pigmento {getColorName(pigmentColor, OBJECT_PRESETS).toLowerCase()}
            <span aria-hidden="true"> · </span>
            Luz {getColorName(lightColor, LIGHT_PRESETS).toLowerCase()}{' '}
            <span className="font-mono text-zinc-500">({analysis.lightCode})</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar painel do objeto"
          className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Perceived Color */}
      <div className="flex items-center justify-between gap-3 py-3 border-b border-white/10">
        <span className="text-xs text-zinc-400">Cor percebida</span>
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="w-4 h-4 rounded-sm border border-white/30 shrink-0"
            style={{ backgroundColor: analysis.perceivedHex }}
          />
          <span className="text-sm font-semibold text-white">{analysis.perceivedName}</span>
        </div>
      </div>

      {/* Diffused vs Absorbed */}
      <div className="grid grid-cols-2 gap-4 pt-3">
        <div>
          <p className="text-[11px] font-semibold text-zinc-300 mb-2">
            Difundido
            {analysis.isWhiteLight && (
              <span className="text-zinc-500 font-normal"> ({analysis.reflected.length}/7)</span>
            )}
          </p>
          <ChannelList items={analysis.reflected} emptyLabel="Nenhuma" />
        </div>
        <div className="border-l border-white/10 pl-4">
          <p className="text-[11px] font-semibold text-zinc-300 mb-2">
            Absorvido
            {analysis.isWhiteLight && (
              <span className="text-zinc-500 font-normal"> ({analysis.absorbed.length}/7)</span>
            )}
          </p>
          <ChannelList items={analysis.absorbed} emptyLabel="Nenhuma" />
        </div>
      </div>

      {/* Footer note */}
      <p className="text-[11px] text-zinc-500 mt-3 pt-2.5 border-t border-white/10">
        {analysis.isWhiteLight
          ? analysis.absorbed.length === 0
            ? 'A luz branca contém as 7 cores do arco-íris e todas foram difundidas.'
            : analysis.reflected.length === 0
              ? 'O pigmento preto absorve todas as 7 cores do arco-íris.'
              : 'O pigmento puro difunde apenas sua própria cor monocromática e absorve as outras 6.'
          : analysis.reflected.length === 0
            ? 'Como a cor monocromática incidente não é refletida pelo pigmento, ele a absorve e parece preto.'
            : 'O pigmento difunde exatamente a cor monocromática incidente.'}
      </p>
    </aside>
  );
}
