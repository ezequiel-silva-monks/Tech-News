import { useEffect, useId, useRef, useState } from "react";
import {
  clampQuizQuestionCount,
  quizQuestionLimits,
} from "../../shared/quiz.ts";
import type { NewsCategory } from "../../shared/types.ts";

const categories: Record<NewsCategory, string> = {
  latest: "Últimas de tecnologia",
  headlines: "Destaques de tecnologia",
};

const categoryDescriptions: Record<NewsCategory, string> = {
  latest:
    "Notícias sobre tecnologia, ordenadas da mais recente para a mais antiga.",
  headlines:
    "Manchetes da categoria de tecnologia selecionadas pela GNews.",
};

const newsQuantityOptions = [1, 5, 10];

function formatNewsOption(value: number): string {
  return `${value} ${value === 1 ? "notícia" : "notícias"}`;
}

function formatQuestionOption(value: number): string {
  if (value === 0) return "Sem quiz";

  return `${value} ${value === 1 ? "pergunta" : "perguntas"}`;
}

type QuantitySelectProps = {
  label: string;
  options: number[];
  formatOption: (value: number) => string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
};

function QuantitySelect({
  label,
  options,
  formatOption,
  value,
  onChange,
  disabled = false,
}: QuantitySelectProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedIndex = Math.max(0, options.indexOf(value));

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      optionRefs.current[selectedIndex]?.focus();
    }
  }, [open, selectedIndex]);

  function closeAndFocus() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function selectOption(option: number) {
    onChange(option);
    closeAndFocus();
  }

  return (
    <div
      className="custom-select"
      ref={rootRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <span id={`${id}-label`} className="custom-select__label">
        {label}
      </span>

      <button
        ref={triggerRef}
        id={`${id}-trigger`}
        type="button"
        className="custom-select__trigger"
        disabled={disabled}
        aria-labelledby={`${id}-label ${id}-value`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-listbox` : undefined}
        onClick={() => setOpen((previous) => !previous)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }

          if (event.key === "Escape") {
            setOpen(false);
          }
        }}
      >
        <span id={`${id}-value`}>
          {formatOption(value)}
        </span>

        <span
          className={`custom-select__chevron ${open ? "is-open" : ""}`}
          aria-hidden="true"
        >
          ▾
        </span>
      </button>

      {open && (
        <div
          id={`${id}-listbox`}
          className="custom-select__dropdown"
          role="listbox"
          aria-labelledby={`${id}-label`}
        >
          {options.map((option, index) => (
            <button
              key={option}
              ref={(element) => {
                optionRefs.current[index] = element;
              }}
              type="button"
              role="option"
              aria-selected={value === option}
              tabIndex={-1}
              className="custom-select__option"
              onClick={() => selectOption(option)}
              onKeyDown={(event) => {
                let targetIndex: number | undefined;

                switch (event.key) {
                  case "ArrowDown":
                    targetIndex = (index + 1) % options.length;
                    break;

                  case "ArrowUp":
                    targetIndex =
                      (index - 1 + options.length) %
                      options.length;
                    break;

                  case "Home":
                    targetIndex = 0;
                    break;

                  case "End":
                    targetIndex = options.length - 1;
                    break;

                  case "Escape":
                    event.preventDefault();
                    closeAndFocus();
                    return;

                  case "Tab":
                    // Retorna ao botão antes da navegação padrão por Tab.
                    setOpen(false);
                    triggerRef.current?.focus();
                    return;
                }

                if (targetIndex !== undefined) {
                  event.preventDefault();
                  optionRefs.current[targetIndex]?.focus();
                }
              }}
            >
              <span>{formatOption(option)}</span>

              {value === option && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type QueryFormProps = {
  category: NewsCategory | null;
  count: number;
  questionCount: number;
  loading: boolean;
  onCategoryChange: (category: NewsCategory) => void;
  onCountChange: (count: number) => void;
  onQuestionCountChange: (count: number) => void;
  onSubmit: () => void;
};

export default function QueryForm({
  category,
  count,
  questionCount,
  loading,
  onCategoryChange,
  onCountChange,
  onQuestionCountChange,
  onSubmit,
}: QueryFormProps) {
  const questionLimits = quizQuestionLimits(count);
  const questionOptions = [
    0,
    ...Array.from(
      { length: questionLimits.max - questionLimits.min + 1 },
      (_, offset) => questionLimits.min + offset,
    ),
  ];
  const selectedQuestionCount =
    questionCount === 0 ? 0 : clampQuizQuestionCount(questionCount, count);

  return (
    <form
      className="settings-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      aria-busy={loading}
    >
      <fieldset className="form-fieldset" disabled={loading}>
        <div className="category-grid">
          {(Object.entries(categories) as [NewsCategory, string][]).map(
            ([value, label]) => (
              <label className="category-option" key={value}>
                <input
                  type="radio"
                  name="category"
                  value={value}
                  checked={category === value}
                  onChange={() => onCategoryChange(value)}
                  required
                />

                <span className="category-card">
                  <span className="category-card__top">
                    <span className="category-card__title">{label}</span>
                    <span
                      className="category-card__indicator"
                      aria-hidden="true"
                    />
                  </span>

                  <span className="category-card__description">
                    {categoryDescriptions[value]}
                  </span>
                </span>
              </label>
            ),
          )}
        </div>
      </fieldset>

      {category && (
        <fieldset className="form-fieldset" disabled={loading}>
          <legend className="sr-only">Quantidade de notícias</legend>

          <QuantitySelect
            label="Quantidade de notícias"
            options={newsQuantityOptions}
            formatOption={formatNewsOption}
            value={count}
            onChange={onCountChange}
            disabled={loading}
          />
        </fieldset>
      )}

      {category && (
        <fieldset className="form-fieldset" disabled={loading}>
          <legend className="sr-only">Quantidade de perguntas do quiz</legend>

          <QuantitySelect
            label="Quantidade de perguntas do quiz"
            options={questionOptions}
            formatOption={formatQuestionOption}
            value={selectedQuestionCount}
            onChange={onQuestionCountChange}
            disabled={loading}
          />

          {selectedQuestionCount === 0 && (
            <p className="form-note">
              Apenas as notícias serão geradas; você ainda pode montar o quiz depois.
            </p>
          )}
        </fieldset>
      )}

      <div className="form-actions">
        <button
          className="button button--primary"
          type="submit"
          disabled={!category || loading}
        >
          Explorar notícias
          <span aria-hidden="true">→</span>
        </button>
      </div>
    </form>
  );
}
