import { useId } from "react";

export type SealTone = "verified" | "revoked" | "expired" | "none";

const WORDS: Record<SealTone, { top: string; bottom: string; center: string }> = {
  verified: { top: "CONSTANCIA DE IDENTIDAD", bottom: "REGISTRADA EN STELLAR", center: "VERIFICADO" },
  revoked: { top: "CONSTANCIA DE IDENTIDAD", bottom: "RETIRADA EN STELLAR", center: "REVOCADO" },
  expired: { top: "CONSTANCIA DE IDENTIDAD", bottom: "VENCIDA EN STELLAR", center: "VENCIDO" },
  none: { top: "SIN CONSTANCIA", bottom: "NADA REGISTRADO EN STELLAR", center: "SIN VERIFICAR" },
};

/** A rubber stamp, the way Colombian notaries and chambers of commerce seal a document. */
export function Seal({ tone, date, land }: { tone: SealTone; date?: string; land?: boolean }) {
  const id = useId();
  const w = WORDS[tone];
  return (
    <svg
      className={`seal seal--${tone}${land ? " seal--land" : ""}`}
      viewBox="0 0 200 200"
      role="img"
      aria-label={w.center.toLowerCase()}
    >
      <defs>
        <path id={`${id}-top`} d="M24,100 A76,76 0 0,1 176,100" />
        <path id={`${id}-bottom`} d="M14,100 A86,86 0 0,0 186,100" />
        <filter id={`${id}-ink`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" />
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.9 1.45" />
          <feComposite in="SourceGraphic" operator="in" />
        </filter>
      </defs>
      <g filter={`url(#${id}-ink)`}>
        <circle cx="100" cy="100" r="94" className="seal__ring" strokeWidth="5" />
        <circle cx="100" cy="100" r="62" className="seal__ring" strokeWidth="2" />
        <text className="seal__ringtext">
          <textPath href={`#${id}-top`} startOffset="50%" textAnchor="middle">
            {w.top}
          </textPath>
        </text>
        <text className="seal__ringtext">
          <textPath href={`#${id}-bottom`} startOffset="50%" textAnchor="middle">
            {w.bottom}
          </textPath>
        </text>
        <text x="100" y="68" textAnchor="middle" className="seal__date">
          TESTNET
        </text>
        <rect x="8" y="80" width="184" height="40" className="seal__band" strokeWidth="3" />
        <text
          x="100"
          y="109"
          textAnchor="middle"
          className="seal__center"
          textLength="164"
          lengthAdjust="spacingAndGlyphs"
        >
          {w.center}
        </text>
        {date && (
          <text x="100" y="140" textAnchor="middle" className="seal__date">
            {date}
          </text>
        )}
      </g>
    </svg>
  );
}
