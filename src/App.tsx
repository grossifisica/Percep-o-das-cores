/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { INITIAL_STATE, type ObjectId } from './scene/colorPhysics';
import { createOpticsScene, type OpticsSceneHandle } from './scene/opticsScene';
import { ControlDock } from './components/ControlDock';
import { ObjectInspector } from './components/ObjectInspector';

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<OpticsSceneHandle | null>(null);

  const [lightColor, setLightColor] = useState<string>(INITIAL_STATE.lightColor);
  const [lightIntensity, setLightIntensity] = useState<number>(INITIAL_STATE.lightIntensity);
  const [colors, setColors] = useState<Record<ObjectId, string>>(() => ({
    ...INITIAL_STATE.colors,
  }));
  const [selectedObject, setSelectedObject] = useState<ObjectId | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [contextLost, setContextLost] = useState<boolean>(false);

  // Mount Three.js scene once in an isolated container ref
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const handle = createOpticsScene(
      mount,
      {
        lightColor: INITIAL_STATE.lightColor,
        lightIntensity: INITIAL_STATE.lightIntensity,
        colors: { ...INITIAL_STATE.colors },
        selectedObject: null,
      },
      {
        onSelectObject: (id) => setSelectedObject(id),
        onContextLost: (lost) => setContextLost(lost),
      },
    );
    sceneRef.current = handle;

    return () => {
      handle.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Push state updates imperatively without rebuilding the WebGL canvas
  useEffect(() => {
    sceneRef.current?.updateState({
      lightColor,
      lightIntensity,
      colors,
      selectedObject,
    });
  }, [lightColor, lightIntensity, colors, selectedObject]);

  // Keyboard shortcut 'H' toggles the bottom control dock
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (ev.key === 'h' || ev.key === 'H') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleObjectColorChange = useCallback((id: ObjectId, hex: string) => {
    setColors((prev) => ({ ...prev, [id]: hex }));
  }, []);

  const handleResetAll = useCallback(() => {
    setLightColor(INITIAL_STATE.lightColor);
    setLightIntensity(INITIAL_STATE.lightIntensity);
    setColors({ ...INITIAL_STATE.colors });
    setSelectedObject(null);
    sceneRef.current?.resetCamera();
  }, []);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0d0f14] text-zinc-100 select-none">
      {/* Dedicated WebGL mount container */}
      <div
        ref={canvasMountRef}
        className="absolute inset-0 w-full h-full"
        aria-label="Cena 3D com esfera, pirâmide e cubo sobre uma mesa preta"
      />

      {/* Minimal Top-Left Title Overlay (no pills, no backdrop blur over WebGL) */}
      <header className="fixed top-5 left-6 z-10 pointer-events-none">
        <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-white">
          Percepção das cores - Prof. Grossi
        </h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Clique em um objeto para ver o que foi difundido e absorvido
        </p>
      </header>

      {/* Graceful fallback if WebGL context is lost */}
      {contextLost && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0d0f14]/95 p-6 text-center">
          <div className="max-w-sm space-y-2">
            <h2 className="text-base font-semibold text-white">Renderização 3D interrompida</h2>
            <p className="text-sm text-zinc-400">
              O contexto gráfico foi perdido temporariamente. Recarregue a página se a cena não retornar automaticamente.
            </p>
          </div>
        </div>
      )}

      {/* Selected Object Optical Inspector (top-right, only visible when an object is clicked) */}
      {selectedObject && (
        <ObjectInspector
          objectId={selectedObject}
          lightColor={lightColor}
          lightIntensity={lightIntensity}
          pigmentColor={colors[selectedObject]}
          onClose={() => setSelectedObject(null)}
        />
      )}

      {/* Unified Collapsible Bottom Control Dock */}
      <ControlDock
        lightColor={lightColor}
        lightIntensity={lightIntensity}
        colors={colors}
        selectedObject={selectedObject}
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((prev) => !prev)}
        onLightColorChange={setLightColor}
        onLightIntensityChange={setLightIntensity}
        onObjectColorChange={handleObjectColorChange}
        onSelectObject={setSelectedObject}
        onResetAll={handleResetAll}
      />
    </div>
  );
}
