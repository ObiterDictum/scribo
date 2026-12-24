import type { CSSProperties, ReactNode, SVGProps } from 'react'

export type IconWeight = 'regular' | 'bold' | 'fill'

export interface IconProps extends Omit<
  SVGProps<SVGSVGElement>,
  'children' | 'color'
> {
  size?: number
  weight?: string
  color?: string
  mirrored?: boolean
}

function IconBase({
  size = 24,
  weight = 'regular',
  color = 'currentColor',
  mirrored = false,
  style,
  children,
  ...rest
}: IconProps & { children: ReactNode }) {
  const strokeWidth = weight === 'bold' ? 2.25 : weight === 'fill' ? 2 : 1.75
  const labelled =
    rest['aria-label'] !== undefined || rest['aria-labelledby'] !== undefined
  const ariaHidden = rest['aria-hidden'] ?? (labelled ? undefined : true)
  const iconStyle: CSSProperties = {
    color,
    ...(mirrored ? { transform: 'scaleX(-1)' } : {}),
    ...style,
  }
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={ariaHidden}
      focusable="false"
      style={iconStyle}
      {...rest}
    >
      {children}
    </svg>
  )
}

export function AlignBottom(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 20h16M12 4v12M8 12l4 4 4-4" />
    </IconBase>
  )
}

export function AlignTop(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 4h16M12 8v12M8 12l4-4 4 4" />
    </IconBase>
  )
}

export function ArrowClockwise(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 4v5h-5" />
    </IconBase>
  )
}

export function ArrowCounterClockwise(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 12a8 8 0 1 0 2.34-5.66" />
      <path d="M4 4v5h5" />
    </IconBase>
  )
}

export function ArrowsClockwise(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 12a8 8 0 0 1 14.34-4.66M20 7v5h-5" />
      <path d="M20 12a8 8 0 0 1-14.34 4.66M4 17v-5h5" />
    </IconBase>
  )
}

export function ArrowsInSimple(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M9 9L4 4M9 4H4v5" />
      <path d="M15 9l5-5M15 4h5v5" />
      <path d="M9 15l-5 5M9 20H4v-5" />
      <path d="M15 15l5 5M15 20h5v-5" />
    </IconBase>
  )
}

export function ArrowsOutSimple(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 4l6 6M4 9V4h5" />
      <path d="M20 4l-6 6M20 9V4h-5" />
      <path d="M4 20l6-6M4 15v5h5" />
      <path d="M20 20l-6-6M20 15v5h-5" />
    </IconBase>
  )
}

export function BookOpen(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 6C10 4.7 7.7 4 5 4v14c2.7 0 5 .7 7 2 2-1.3 4.3-2 7-2V4c-2.7 0-5 .7-7 2z" />
      <path d="M12 6v14" />
    </IconBase>
  )
}

export function Bookmarks(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M7 4h10v16l-5-3-5 3z" />
      <path d="M4 7v13l3-2" />
    </IconBase>
  )
}

export function Browser(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 9h18M6 7h.01M8.5 7h.01" />
    </IconBase>
  )
}

export function CaretDown(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 9l6 6 6-6" />
    </IconBase>
  )
}

export function CaretLeft(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M15 6l-6 6 6 6" />
    </IconBase>
  )
}

export function CaretRight(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M9 6l6 6-6 6" />
    </IconBase>
  )
}

export function CaretUp(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 15l6-6 6 6" />
    </IconBase>
  )
}

export function ChatText(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 5h16v11H9l-5 4z" />
      <path d="M8 9h8M8 12h5" />
    </IconBase>
  )
}

export function Check(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 12.5l4.5 4.5L19 7" />
    </IconBase>
  )
}

export function CheckCircle(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12l3 3 5-6" />
    </IconBase>
  )
}

export function ClipboardText(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="5" y="5" width="14" height="16" rx="2" />
      <path d="M9 5V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1M9 11h6M9 15h4" />
    </IconBase>
  )
}

export function Command(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M9 9h6v6H9z" />
      <path d="M9 9V7a2 2 0 1 0-2 2h2M15 9V7a2 2 0 1 1 2 2h-2M9 15v2a2 2 0 1 1-2-2h2M15 15v2a2 2 0 1 0 2-2h-2" />
    </IconBase>
  )
}

export function Copy(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </IconBase>
  )
}

export function DotsThree(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </IconBase>
  )
}

export function DotsSixVertical(props: IconProps) {
  return (
    <IconBase {...props}>
      {[6, 12, 18].map((y) => (
        <g key={y} fill="currentColor" stroke="none">
          <circle cx="9" cy={y} r="1.4" />
          <circle cx="15" cy={y} r="1.4" />
        </g>
      ))}
    </IconBase>
  )
}

export function DownloadSimple(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 4v11M8 12l4 4 4-4M5 20h14" />
    </IconBase>
  )
}

export function Eraser(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 15l9-9 6 6-8 8H7z" />
      <path d="M10 20h10M9 10l6 6" />
    </IconBase>
  )
}

export function EyeSlash(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
      <circle cx="12" cy="12" r="3" />
      <path d="M4 4l16 16" />
    </IconBase>
  )
}

export function FileDoc(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 12h6M9 16h6" />
    </IconBase>
  )
}

export function FileText(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 11h6M9 15h4" />
    </IconBase>
  )
}

export function FloppyDisk(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 4h11l3 3v13H5z" />
      <path d="M8 4v5h7V4M8 20v-6h8v6" />
    </IconBase>
  )
}

export function FolderOpen(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3 19V6a1 1 0 0 1 1-1h5l2 3h8a1 1 0 0 1 1 1v2" />
      <path d="M3 19l3-8h16l-3 8z" />
    </IconBase>
  )
}

export function Hash(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16" />
    </IconBase>
  )
}

export function Highlighter(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M8 15l8-8 4 4-8 8z" />
      <path d="M8 15l-2 5h6l2-3M4 20h16" />
    </IconBase>
  )
}

export function Image(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="M4 17l5-5 4 4 3-3 4 4" />
    </IconBase>
  )
}

export function Info(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8v.01" />
    </IconBase>
  )
}

export function Link(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" />
    </IconBase>
  )
}

export function ListBullets(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="5" cy="7" r="1" fill="currentColor" stroke="none" />
      <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="5" cy="17" r="1" fill="currentColor" stroke="none" />
      <path d="M9 7h11M9 12h11M9 17h11" />
    </IconBase>
  )
}

export function ListChecks(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 7l2 2 3-3M11 7h9M4 16l2 2 3-3M11 16h9" />
    </IconBase>
  )
}

export function ListDashes(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h11" />
    </IconBase>
  )
}

export function ListNumbers(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 5v3M4.5 8h1M5 11v3M4.5 14h1M5 17v3M4.5 20h1" />
      <path d="M10 7h10M10 13h10M10 19h10" />
    </IconBase>
  )
}

export function MagnifyingGlass(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </IconBase>
  )
}

export function MagnifyingGlassMinus(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M8 11h6M16 16l4.5 4.5" />
    </IconBase>
  )
}

export function MagnifyingGlassPlus(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M8 11h6M11 8v6M16 16l4.5 4.5" />
    </IconBase>
  )
}

export function NotePencil(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 3h14v8M5 3v18h7" />
      <path d="M9 9h6M9 13h4" />
      <path d="M14 20l1.5-3.5L20 12l3 3-4.5 4.5z" />
    </IconBase>
  )
}

export function PencilSimple(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 20l4-1 11-11-3-3L5 16z" />
      <path d="M14 5l3 3" />
    </IconBase>
  )
}

export function Plus(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 5v14M5 12h14" />
    </IconBase>
  )
}

export function Printer(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M7 8V4h10v4" />
      <rect x="5" y="8" width="14" height="8" rx="2" />
      <path d="M7 16h10v4H7z" />
    </IconBase>
  )
}

export function RectangleDashed(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" strokeDasharray="3 3" />
    </IconBase>
  )
}

export function Ruler(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="2" y="8" width="20" height="8" rx="1" />
      <path d="M6 8v3M10 8v4M14 8v3M18 8v4" />
    </IconBase>
  )
}

export function Scales(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 4v16M7 20h10M5 8h14M6.5 8L3.5 14h6zM17.5 8l-3 6h6z" />
    </IconBase>
  )
}

export function Scissors(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <path d="M8 8l12 12M8 16L20 4" />
    </IconBase>
  )
}

export function SidebarSimple(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </IconBase>
  )
}

export function SplitVertical(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M12 4v4M12 10v4M12 16v4" />
    </IconBase>
  )
}

export function Swap(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 8h15l-3-3M20 16H5l3 3" />
    </IconBase>
  )
}

export function Table(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M3 14h18M9 4v16M15 4v16" />
    </IconBase>
  )
}

export function Tag(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3 11V4h7l11 11-7 7z" />
      <circle cx="7" cy="8" r="1.3" />
    </IconBase>
  )
}

export function TextAa(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3 18L7.5 6 12 18M4.5 14h6" />
      <path d="M14 12.5c1.5-.8 4-.4 4 1.5v4M18 15c-2.5 0-4 .7-4 2 0 1 .8 1.5 2 1.5 1.6 0 2-.8 2-1.5" />
    </IconBase>
  )
}

export function TextAlignCenter(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 6h16M7 10h10M5 14h14M8 18h8" />
    </IconBase>
  )
}

export function TextAlignJustify(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 6h16M4 10h16M4 14h16M4 18h16" />
    </IconBase>
  )
}

export function TextAlignLeft(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 6h16M4 10h10M4 14h14M4 18h8" />
    </IconBase>
  )
}

export function TextAlignRight(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 6h16M10 10h10M6 14h14M12 18h8" />
    </IconBase>
  )
}

export function TextB(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M7 5h6a3 3 0 0 1 0 6H7zM7 11h7a4 4 0 0 1 0 8H7z" />
    </IconBase>
  )
}

export function TextColor(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 16L11 4h2l6 12M8 12h8" />
      <path d="M4 20h16" />
    </IconBase>
  )
}

export function TextIndent(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 6h16M10 10h10M10 14h10M10 18h10M4 10l3 2-3 2" />
    </IconBase>
  )
}

export function TextItalic(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M15 5h-4M13 5l-4 14M5 19h4" />
    </IconBase>
  )
}

export function TextOutdent(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 6h16M10 10h10M10 14h10M10 18h10M7 10l-3 2 3 2" />
    </IconBase>
  )
}

export function TextStrikethrough(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 4h14M12 4v6M4 12h16M12 12v8M8 20h8" />
    </IconBase>
  )
}

export function TextSubscript(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 5h10M9 5v10" />
      <path d="M14 16c0-1 1.5-1.5 2.5-1 1 .4 1 1.5 0 2.2L14 20h4" />
    </IconBase>
  )
}

export function TextSuperscript(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 9h10M9 9v10" />
      <path d="M14 4c0-1 1.5-1.5 2.5-1 1 .4 1 1.5 0 2.2L14 8h4" />
    </IconBase>
  )
}

export function TextUnderline(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 5h16M12 5v9M5 20h14" />
    </IconBase>
  )
}

export function Trash(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6" />
    </IconBase>
  )
}

export function TreeStructure(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <rect x="3" y="17" width="6" height="4" rx="1" />
      <rect x="15" y="17" width="6" height="4" rx="1" />
      <path d="M12 7v10M6 17v-3h12v3" />
    </IconBase>
  )
}

export function X(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </IconBase>
  )
}

export function XCircle(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9l6 6M15 9l-6 6" />
    </IconBase>
  )
}

export function LinkBreak(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M10 14l-2 2a3.5 3.5 0 0 1-5-5l3-3" />
      <path d="M14 10l2-2a3.5 3.5 0 0 1 5 5l-3 3" />
      <path d="M4 4l16 16" />
    </IconBase>
  )
}
