interface CommitSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  className?: string;
  onChange: (value: number) => void;
  /** The control was released: send without waiting for the pause. */
  onCommit: () => void;
}

/** Range input that reports every movement and the release, for optimistic controls. */
export function CommitSlider({ label, value, min, max, step, className = '', onChange, onCommit }: CommitSliderProps) {
  return (
    <input
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={onCommit}
      onTouchEnd={onCommit}
      onKeyUp={onCommit}
      onBlur={onCommit}
      className={`w-full min-w-0 ${className}`}
    />
  );
}
