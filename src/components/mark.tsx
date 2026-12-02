// The Tryout mark: a stopwatch on the 256-unit grid with the tilted highlighter band (brand/mark.js).
export function Mark({
  size = 32,
  ink = '#000F1D',
  band = '#FFD731',
  className,
  title,
}: {
  size?: number
  ink?: string
  band?: string
  className?: string
  title?: string
}) {
  return (
    <svg
      viewBox="0 0 256 256"
      width={size}
      height={size}
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path fill={band} d="m12.61 169.08 229.44-16.04 3.34 47.88-229.44 16.04Z" />
      <path
        fill={ink}
        fillRule="evenodd"
        d="M58 152a70 70 0 1 0 140 0a70 70 0 1 0-140 0m24 0a46 46 0 1 0 92 0a46 46 0 1 0-92 0"
      />
      <path fill={ink} d="M116 52h24v34h-24ZM92 30h72v24H92Z" />
      <path fill={ink} d="M132.75 162.65 116.37 151.17 139.31 118.46 155.69 129.94Z" />
    </svg>
  )
}

export function Lockup({ size = 30, className }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ''}`}>
      <Mark size={size} />
      <span className="text-[19px] font-[550] tracking-[-0.03em]">Tryout</span>
    </span>
  )
}
