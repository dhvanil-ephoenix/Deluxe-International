"use client";

import React, { useState, useRef, useEffect, useCallback, useId, type ReactNode } from "react";
import { ChevronDown, Check } from "lucide-react";

export interface FilterDropdownOption {
  value: string;
  label: string;
}

interface FilterDropdownProps {
  value: string;
  onChange: (value: string) => void;
  options: (string | FilterDropdownOption)[];
  allLabel?: string;
  allValue?: string;
  ariaLabel: string;
  className?: string;
  id?: string;
  includeAllOption?: boolean;
  disabled?: boolean;
  leadingIcon?: ReactNode;
  triggerClassName?: string;
  selectedPrefix?: string;
  allowSelectedOverflow?: boolean;
}

export function getFilterDropdownWidth(baseWidth: number, prefix: string, value: string) {
  if (!value) return undefined;
  const labelLength = `${prefix}: ${value}`.length;
  return Math.max(baseWidth, Math.min(280, Math.ceil(labelLength * 7.2 + 42)));
}

export function getFilterDropdownWidthStyle(baseWidth: number, prefix: string, value: string) {
  const width = getFilterDropdownWidth(baseWidth, prefix, value);
  return width === undefined
    ? undefined
    : ({ "--filter-dropdown-width": `${width}px` } as React.CSSProperties);
}

export default function FilterDropdown({
  value,
  onChange,
  options,
  allLabel = "All",
  allValue = "",
  ariaLabel,
  className = "",
  id: customId,
  includeAllOption = true,
  disabled = false,
  leadingIcon,
  triggerClassName = "",
  selectedPrefix,
  allowSelectedOverflow = false,
}: FilterDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const generatedId = useId();
  const dropdownId = customId || generatedId;

  // Normalize options to { value, label } format with the default "all" option as index 0
  const normalizedOptions: FilterDropdownOption[] = [
    ...(includeAllOption ? [{ value: allValue, label: allLabel }] : []),
    ...options.map((opt) => typeof opt === "string" ? { value: opt, label: opt } : opt),
  ];

  const selectedIndex = normalizedOptions.findIndex((opt) => opt.value === value);
  const selectedOption = selectedIndex >= 0 ? normalizedOptions[selectedIndex] : normalizedOptions[0];

  // Close dropdown and reset highlight
  const closeDropdown = useCallback(() => {
    setIsOpen(false);
    setHighlightedIndex(-1);
  }, []);

  // Handle outside clicks
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        closeDropdown();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside, { passive: true });
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [isOpen, closeDropdown]);

  // Keep highlighted item visible during keyboard navigation
  useEffect(() => {
    if (!isOpen || highlightedIndex < 0 || !listRef.current) return;
    const item = listRef.current.children[highlightedIndex] as HTMLElement | undefined;
    if (item) {
      item.scrollIntoView({ block: "nearest" });
    }
  }, [highlightedIndex, isOpen]);

  // When opening, initialize highlightedIndex to current selected option
  const openDropdown = () => {
    if (disabled) return;
    setIsOpen(true);
    setHighlightedIndex(selectedIndex >= 0 ? selectedIndex : 0);
  };

  const toggleDropdown = () => {
    if (isOpen) {
      closeDropdown();
    } else {
      openDropdown();
    }
  };

  const handleSelect = (val: string) => {
    onChange(val);
    closeDropdown();
    triggerRef.current?.focus();
  };

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openDropdown();
      }
      return;
    }

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setHighlightedIndex((prev) =>
          prev < normalizedOptions.length - 1 ? prev + 1 : 0
        );
        break;
      case "ArrowUp":
        e.preventDefault();
        setHighlightedIndex((prev) =>
          prev > 0 ? prev - 1 : normalizedOptions.length - 1
        );
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        if (highlightedIndex >= 0 && highlightedIndex < normalizedOptions.length) {
          handleSelect(normalizedOptions[highlightedIndex].value);
        }
        break;
      case "Escape":
        e.preventDefault();
        closeDropdown();
        triggerRef.current?.focus();
        break;
      case "Tab":
        closeDropdown();
        break;
      default:
        break;
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${className}`}
      onKeyDown={handleKeyDown}
    >
      {/* Trigger Button - Matches exact original layout and styling */}
      <button
        ref={triggerRef}
        type="button"
        id={dropdownId}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        onClick={toggleDropdown}
        disabled={disabled}
        className={`relative h-11 w-full rounded-control border bg-white text-xs text-ink flex items-center justify-between text-left transition-colors select-none ${
          leadingIcon ? "pl-9 pr-3" : "px-3"
        } ${disabled ? "cursor-not-allowed bg-slate-50 text-muted opacity-60" : "cursor-pointer"} ${
          isOpen
            ? "border-accent ring-1 ring-accent/30"
            : "border-border hover:border-slate-300 focus:border-accent focus:outline-none"
        } ${triggerClassName}`}
      >
        {leadingIcon && <span className="pointer-events-none absolute left-3 flex items-center text-muted">{leadingIcon}</span>}
        <span className={`min-w-0 pr-2 font-medium ${allowSelectedOverflow ? "overflow-hidden text-ellipsis whitespace-nowrap" : "truncate"}`}>
          {selectedOption
            ? selectedPrefix && selectedOption.value !== allValue
              ? `${selectedPrefix}: ${selectedOption.label}`
              : selectedOption.label
            : allLabel}
        </span>
        <ChevronDown
          size={14}
          className={`shrink-0 text-muted transition-transform duration-150 ${
            isOpen ? "rotate-180 text-primary" : ""
          }`}
        />
      </button>

      {/* Dropdown Menu - Capped at exactly 7 items before scrollable */}
      {isOpen && (
        <ul
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          tabIndex={-1}
          className="absolute left-0 top-full z-40 mt-1.5 max-h-[252px] w-max min-w-full max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto overscroll-contain rounded-control border border-border bg-white py-1 shadow-lg focus:outline-none"
        >
          {normalizedOptions.map((opt, index) => {
            const isSelected = opt.value === value;
            const isHighlighted = index === highlightedIndex;

            return (
              <li
                key={`${opt.value}-${index}`}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => handleSelect(opt.value)}
                className={`min-h-9 h-auto gap-2 px-3 py-2 text-xs flex items-start justify-between cursor-pointer select-none transition-colors ${
            isSelected
                    ? isHighlighted
                      ? "bg-slate-200 text-ink font-semibold"
                      : "bg-slate-100 text-ink font-semibold"
                    : isHighlighted
                    ? "bg-slate-100 text-ink font-normal"
                    : "text-ink hover:bg-slate-100 font-normal"
                }`}
              >
                <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap pr-1 leading-4">{opt.label}</span>
                {isSelected && (
                  <Check size={14} className="mt-0.5 shrink-0 text-ink" />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
