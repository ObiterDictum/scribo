import {
  rulerLabel,
  rulerMarkers,
  rulerTicks,
  type ParagraphFace,
  type RulerGeometry,
} from '@scribo/core'

const CM_PX = 96 / 2.54
const MIN_LABEL_SPACING_PX = 18
const MIN_TICK_SPACING_PX = 3

export function rulerLabelStepCm(pxPerCm: number) {
  for (const step of [1, 2, 5]) {
    if (pxPerCm * step >= MIN_LABEL_SPACING_PX) return step
  }
  return 5
}

export function rulerMinorTicks(lengthPx: number, scale: number) {
  const result: Array<{ positionPx: number; half: boolean }> = []
  const step = CM_PX / 4 // 0.25 cm minor ticks
  const quarterSpacing = step * scale
  const halfSpacing = quarterSpacing * 2
  if (quarterSpacing < MIN_TICK_SPACING_PX && halfSpacing < MIN_TICK_SPACING_PX)
    return result
  for (let i = 1; i * step < lengthPx - 1; i += 1) {
    if (i % 4 === 0) continue // skip whole-cm positions (drawn with label)
    const half = i % 2 === 0
    if (quarterSpacing < MIN_TICK_SPACING_PX && !half) continue
    result.push({ positionPx: i * step, half })
  }
  return result
}

export function DocumentRuler({
  geometry,
  face,
  list,
  zoom,
}: {
  geometry: RulerGeometry
  face?: ParagraphFace
  list?: { leftPx: number; hangingPx: number }
  zoom: number
}) {
  const scale = zoom / 100
  const labelStep = rulerLabelStepCm(CM_PX * scale)
  const markers = rulerMarkers({
    face,
    list,
    columnWidthPx: geometry.column.widthPx,
  })
  const columnLeft = geometry.frame.left + geometry.column.left
  const columnRight = columnLeft + geometry.column.widthPx
  const markerAt = (px: number) => (columnLeft + px) * scale
  const minorPositions = rulerMinorTicks(geometry.box.widthPx, scale)

  return (
    <div
      data-document-ruler
      role="img"
      aria-label={rulerLabel({ geometry, markers })}
      style={{ width: geometry.box.widthPx * scale }}
    >
      <div
        aria-hidden="true"
        className="scribo-ruler-margin"
        style={{ left: 0, width: columnLeft * scale, top: 0, bottom: 0 }}
      />
      <div
        aria-hidden="true"
        className="scribo-ruler-margin"
        style={{ left: columnRight * scale, right: 0, top: 0, bottom: 0 }}
      />
      {minorPositions.map((tick) => (
        <span
          key={`m-${tick.positionPx}`}
          aria-hidden="true"
          className={
            tick.half
              ? 'scribo-ruler-tick-h scribo-ruler-tick-h--half'
              : 'scribo-ruler-tick-h'
          }
          style={{ left: tick.positionPx * scale }}
        />
      ))}
      {rulerTicks(geometry.box.widthPx).map((tick) =>
        tick.label !== undefined &&
        tick.positionPx > 0 &&
        Number(tick.label) % labelStep === 0 ? (
          <span
            key={tick.positionPx}
            aria-hidden="true"
            className="scribo-ruler-label-h"
            style={{ left: tick.positionPx * scale }}
          >
            {tick.label}
          </span>
        ) : null,
      )}
      <RulerMarker kind="first" positionPx={markerAt(markers.firstLinePx)} />
      <RulerMarker kind="left" positionPx={markerAt(markers.leftPx)} />
      <RulerMarker kind="right" positionPx={markerAt(markers.rightPx)} />
    </div>
  )
}

export function DocumentVerticalRuler({
  geometry,
  zoom,
}: {
  geometry: RulerGeometry
  zoom: number
}) {
  const scale = zoom / 100
  const labelStep = rulerLabelStepCm(CM_PX * scale)
  const heightPx = geometry.box.heightPx
  const marginTopPx = geometry.frame.top
  const marginBottomStartPx = heightPx - geometry.frame.bottom
  const minorPositions = rulerMinorTicks(heightPx, scale)

  return (
    <div
      data-document-vertical-ruler
      aria-hidden="true"
      style={{ height: heightPx * scale }}
    >
      <div
        className="scribo-ruler-margin"
        style={{ top: 0, height: marginTopPx * scale, left: 0, right: 0 }}
      />
      <div
        className="scribo-ruler-margin"
        style={{
          top: marginBottomStartPx * scale,
          bottom: 0,
          left: 0,
          right: 0,
        }}
      />
      {minorPositions.map((tick) => (
        <span
          key={`mv-${tick.positionPx}`}
          className={
            tick.half
              ? 'scribo-ruler-tick-v scribo-ruler-tick-v--half'
              : 'scribo-ruler-tick-v'
          }
          style={{ top: tick.positionPx * scale }}
        />
      ))}
      {rulerTicks(heightPx).map((tick) =>
        tick.label !== undefined &&
        tick.positionPx > 0 &&
        Number(tick.label) % labelStep === 0 ? (
          <span
            key={tick.positionPx}
            className="scribo-ruler-label-v"
            style={{ top: tick.positionPx * scale }}
          >
            {tick.label}
          </span>
        ) : null,
      )}
    </div>
  )
}

function RulerMarker({
  kind,
  positionPx,
}: {
  kind: 'first' | 'left' | 'right'
  positionPx: number
}) {
  return (
    <span
      aria-hidden="true"
      data-ruler-marker={kind}
      className={`scribo-ruler-marker scribo-ruler-marker--${kind}`}
      style={{ left: positionPx }}
    />
  )
}
