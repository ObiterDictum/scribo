import {
  rulerLabel,
  rulerMarkers,
  rulerTicks,
  type ParagraphFace,
  type RulerGeometry,
} from '@scribo/core'

const CM_PX = 96 / 2.54

function subTicks(lengthPx: number): number[] {
  const result: number[] = []
  const step = CM_PX / 4 // 0.25 cm minor ticks
  for (let i = 1; i * step < lengthPx - 1; i += 1) {
    if (i % 4 === 0) continue // skip whole-cm positions (drawn with label)
    result.push(i * step)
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
  const markers = rulerMarkers({
    face,
    list,
    columnWidthPx: geometry.column.widthPx,
  })
  const columnLeft = geometry.frame.left + geometry.column.left
  const columnRight = columnLeft + geometry.column.widthPx
  const markerAt = (px: number) => (columnLeft + px) * scale
  const minorPositions = subTicks(geometry.box.widthPx)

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
      {minorPositions.map((pos, idx) => {
        const isHalf = (idx + 1) % 3 === 2
        return (
          <span
            key={`m-${pos}`}
            aria-hidden="true"
            className={
              isHalf
                ? 'scribo-ruler-tick-h scribo-ruler-tick-h--half'
                : 'scribo-ruler-tick-h'
            }
            style={{ left: pos * scale }}
          />
        )
      })}
      {rulerTicks(geometry.box.widthPx).map((tick) =>
        tick.label !== undefined && tick.positionPx > 0 ? (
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
  const heightPx = geometry.box.heightPx
  const marginTopPx = geometry.frame.top
  const marginBottomStartPx = heightPx - geometry.frame.bottom
  const minorPositions = subTicks(heightPx)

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
      {minorPositions.map((pos, idx) => {
        const isHalf = (idx + 1) % 3 === 2
        return (
          <span
            key={`mv-${pos}`}
            className={
              isHalf
                ? 'scribo-ruler-tick-v scribo-ruler-tick-v--half'
                : 'scribo-ruler-tick-v'
            }
            style={{ top: pos * scale }}
          />
        )
      })}
      {rulerTicks(heightPx).map((tick) =>
        tick.label !== undefined && tick.positionPx > 0 ? (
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
