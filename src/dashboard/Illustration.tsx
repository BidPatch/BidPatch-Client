const drawings = {
  folder: (
    <g transform="rotate(-7 44 36)">
      <path fill="#8871e9" d="M10 55V18q0-6 6-6h15l8 8h30q6 0 6 6v29Z" />
      <rect x="21" y="19" width="46" height="34" rx="4" fill="#cdc5ff" transform="rotate(-9 44 36)" />
      <rect x="22" y="16" width="44" height="35" rx="4" fill="white" transform="rotate(12 44 36)" />
      <path fill="#aa98ff" d="M10 29h64q6 0 5 6l-4 22q-1 5-7 5H16q-6 0-6-6Z" />
      <path d="M18 38h16" stroke="white" strokeWidth="4" />
      <path fill="#755be0" d="M62 47q10-1 12-12 1 11 11 12-10 2-11 12-2-10-12-12" />
    </g>
  ),
  clipboard: (
    <g transform="rotate(9 44 36)">
      <rect x="18" y="8" width="47" height="58" rx="7" fill="#62bddb" />
      <rect x="23" y="14" width="37" height="46" rx="4" fill="white" />
      <rect x="31" y="5" width="21" height="12" rx="4" fill="#318bbd" />
      <path stroke="#9dd9ef" strokeWidth="3" d="M41 28h12M41 39h12M41 50h7" />
      <path stroke="#409cca" strokeWidth="2.5" fill="none" d="m28 27 3 3 5-6m-8 14 3 3 5-6" />
      <g transform="rotate(24 67 42)">
        <rect x="62" y="19" width="10" height="38" rx="2" fill="#ffb45e" />
        <path fill="#368fbc" d="M62 57h10l-5 9z" />
        <path stroke="white" strokeWidth="3" d="M63 26h8" />
      </g>
    </g>
  ),
  calendar: (
    <g transform="rotate(-8 44 36)">
      <rect x="11" y="13" width="57" height="48" rx="7" fill="#ffc49f" />
      <rect x="11" y="10" width="57" height="48" rx="7" fill="white" />
      <path fill="#ff946b" d="M11 25v-8q0-7 7-7h43q7 0 7 7v8Z" />
      <path stroke="#be654b" strokeWidth="4" d="M25 6v10M54 6v10" />
      <path stroke="#ffb58f" strokeWidth="5" strokeDasharray="0.1 11" d="M22 34h38M22 45h24" />
      <circle cx="63" cy="51" r="16" fill="#ff9268" />
      <path stroke="white" strokeWidth="3.5" fill="none" d="M63 41v10l6 4" />
    </g>
  ),
  edits: (
    <g>
      <rect x="16" y="12" width="42" height="52" rx="6" fill="#86d2b5" transform="rotate(-12 37 38)" />
      <g transform="rotate(8 49 35)">
        <rect x="28" y="7" width="42" height="54" rx="6" fill="white" />
        <path stroke="#83cdb2" strokeWidth="4" d="M37 21h13M37 31h24M37 41h15" />
      </g>
      <circle cx="63" cy="50" r="17" fill="#46b793" />
      <path stroke="white" strokeWidth="2.8" fill="none" d="M54 46h17l-5-5m6 13H55l5 5" />
    </g>
  ),
}

export default function Illustration({ name }: { name: keyof typeof drawings }) {
  return (
    <svg viewBox="0 0 90 74" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="45" cy="65" rx="30" ry="4" fill="currentColor" opacity=".06" />
      {drawings[name]}
    </svg>
  )
}
