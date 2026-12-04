/** The donor's path, which really is a sequence: numbered on purpose. */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="stepper" aria-label="Pasos para donar">
      {steps.map((label, i) => (
        <li
          key={label}
          className={i < current ? "is-done" : i === current ? "is-current" : ""}
          aria-current={i === current ? "step" : undefined}
        >
          <span className="stepper__n" aria-hidden="true">
            {i < current ? "✓" : i + 1}
          </span>
          <span className="stepper__label">{label}</span>
        </li>
      ))}
    </ol>
  );
}
