import { useId, useState } from "react";
import type { ConfigField, ConfigOption } from "@/lib/widgets/types";
import Field from "./Field";

const inputClass = "input";

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => onChange(!checked)}
      className="focus-ring relative h-5 w-8 shrink-0 rounded-full"
      style={{
        background: checked ? "var(--accent)" : "var(--fill-tertiary)",
        transition: "background-color 120ms linear",
      }}
    >
      <span
        className="absolute left-0.5 top-0.5 block h-4 w-4 rounded-full bg-white"
        style={{
          transform: checked ? "translateX(12px)" : undefined,
          boxShadow: "0 1px 2px rgba(0,0,0,0.24)",
          transition: "transform 120ms ease-out",
        }}
      />
    </button>
  );
}

function ListInput({
  value,
  placeholder,
  onChange,
}: {
  value: unknown;
  placeholder?: string;
  onChange: (value: string[]) => void;
}) {
  const text = Array.isArray(value) ? value.join(", ") : String(value ?? "");
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="text"
      value={draft ?? text}
      placeholder={placeholder}
      onPointerDown={(e) => e.stopPropagation()}
      onFocus={() => setDraft(text)}
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(
          e.target.value
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean)
        );
      }}
      className={inputClass}
    />
  );
}

function SearchInput({
  value,
  options,
  placeholder,
  onChange,
}: {
  value: unknown;
  options: ConfigOption[];
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const listId = useId();
  const current = options.find((option) => option.value === value)?.label ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string) => {
    const typed = text.trim().toLowerCase();
    const match = options.find((option) => option.label.toLowerCase() === typed);
    if (match) onChange(match.value);
  };
  return (
    <>
      <input
        type="text"
        list={listId}
        value={draft ?? current}
        placeholder={placeholder}
        autoComplete="off"
        onPointerDown={(e) => e.stopPropagation()}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => {
          commit(e.currentTarget.value);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(e.currentTarget.value);
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          const inputType = e.nativeEvent instanceof InputEvent ? e.nativeEvent.inputType : "";
          if (inputType === "" || inputType === "insertReplacementText") commit(e.target.value);
        }}
        className={inputClass}
      />
      <datalist id={listId}>
        {options.map((option) => (
          <option key={option.value} value={option.label} />
        ))}
      </datalist>
    </>
  );
}

function Control({
  field,
  value,
  config,
  onChange,
}: {
  field: ConfigField;
  value: unknown;
  config: Record<string, unknown>;
  onChange: (value: unknown) => void;
}) {
  switch (field.kind) {
    case "select": {
      const options = typeof field.options === "function" ? field.options(config) : field.options;
      return (
        <select
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          onPointerDown={(e) => e.stopPropagation()}
          className={inputClass}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      );
    }

    case "search":
      return (
        <SearchInput
          value={value}
          options={field.options}
          placeholder={field.placeholder}
          onChange={onChange}
        />
      );

    case "number":
      return (
        <input
          type="number"
          value={value == null || value === "" ? "" : Number(value)}
          min={field.min}
          max={field.max}
          placeholder={field.placeholder}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) =>
            onChange(e.target.value === "" ? undefined : Number(e.target.value))
          }
          className={inputClass}
        />
      );

    case "range":
      return (
        <input
          type="range"
          value={Number(value ?? field.min)}
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          aria-label={field.label}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => onChange(Number(e.target.value))}
          className="range"
        />
      );

    case "date":
      return (
        <input
          type="date"
          value={String(value ?? "")}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => onChange(e.target.value)}
          className={inputClass}
        />
      );

    case "list":
      return (
        <ListInput value={value} placeholder={field.placeholder} onChange={onChange} />
      );

    case "text":
      return (
        <input
          type="text"
          value={String(value ?? "")}
          placeholder={field.placeholder}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => onChange(e.target.value)}
          className={inputClass}
        />
      );

    default:
      // Toggles are laid out as a row by ConfigForm, not through Control.
      return null;
  }
}

export default function ConfigForm({
  fields,
  config,
  onChange,
}: {
  fields: ConfigField[];
  config: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {fields.map((field) =>
        field.kind === "toggle" ? (
          <div key={field.key} className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-medium">{field.label}</div>
              {field.help && (
                <div className="text-[12px] text-secondary">{field.help}</div>
              )}
            </div>
            <Toggle
              checked={Boolean(config[field.key])}
              onChange={(v) => onChange(field.key, v)}
              label={field.label}
            />
          </div>
        ) : (
          <Field
            key={field.key}
            label={
              field.kind === "range" ? (
                <span className="flex items-center justify-between gap-3">
                  {field.label}
                  <span className="tabular font-normal text-secondary">
                    {Number(config[field.key] ?? field.min)}
                    {field.unit}
                  </span>
                </span>
              ) : (
                field.label
              )
            }
            hint={field.help}
          >
            <Control
              field={field}
              value={config[field.key]}
              config={config}
              onChange={(v) => onChange(field.key, v)}
            />
          </Field>
        )
      )}
    </div>
  );
}
