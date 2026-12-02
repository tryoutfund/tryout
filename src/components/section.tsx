import type { ReactNode } from 'react'

/** Section shell: full-width ink rule on top, tag + two-line headline (line 2 in blue) + lede. */
export function Section({
  id,
  tag,
  title,
  accent,
  lede,
  children,
  className = '',
  head = true,
}: {
  id?: string
  tag?: ReactNode
  title?: ReactNode
  accent?: ReactNode
  lede?: ReactNode
  children?: ReactNode
  className?: string
  head?: boolean
}) {
  return (
    <section id={id} className={`scroll-mt-16 border-b border-ink ${className}`}>
      <div className="wrap py-20 md:py-28">
        {head ? <Heading tag={tag} title={title} accent={accent} lede={lede} /> : null}
        {children}
      </div>
    </section>
  )
}

export function Heading({ tag, title, accent, lede, className = '' }: { tag?: ReactNode; title?: ReactNode; accent?: ReactNode; lede?: ReactNode; className?: string }) {
  return (
    <div className={`reveal max-w-[820px] ${className}`}>
      {tag ? <p className="tag mb-6">{tag}</p> : null}
      {title ? (
        <h2 className="text-[clamp(44px,6.6vw,76px)] display">
          {title}
          {accent ? (
            <>
              <br />
              <span className="text-blue">{accent}</span>
            </>
          ) : null}
        </h2>
      ) : null}
      {lede ? <p className="mt-8 max-w-[560px] text-[19px] leading-[1.48] text-slate">{lede}</p> : null}
    </div>
  )
}

/** `<name> text </name>` mono tag like the template. */
export const T = ({ n, children }: { n: string; children: ReactNode }) => (
  <>
    &lt;{n}&gt; <span className="text-ink/80">{children}</span> &lt;/{n}&gt;
  </>
)
