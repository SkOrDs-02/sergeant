/** Знак «Схід» без фону плитки й зовнішніх полів біля назви. */
export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="62 44 388 402"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="256" cy="100" r="35" className="fill-sunrise" />
      <path
        className="stroke-foreground-strong"
        strokeWidth="43"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M124 245 256 167 388 245 M124 327 256 249 388 327 M124 409 256 331 388 409"
      />
    </svg>
  );
}

export default function Wordmark({ small = false }: { small?: boolean }) {
  return (
    <a
      href="/"
      className="inline-flex min-h-11 items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
    >
      <LogoMark size={small ? 18 : 24} />
      <span
        className={`font-bold text-foreground-strong ${small ? "text-xs" : "text-[15px]"}`}
      >
        Sergeant
      </span>
    </a>
  );
}
