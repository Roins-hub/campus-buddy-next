import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type KeyboardEvent
} from 'react'
import { createPortal } from 'react-dom'

export interface SelectOption {
  value: string
  label: string
}

interface SelectProps {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  ariaLabel?: string
  placeholder?: string
  disabled?: boolean
  size?: 'xs' | 'sm' | 'md'
  /** 触发器占满容器宽度；默认按内容宽度（原项目 Select 默认 w-fit） */
  block?: boolean
  className?: string
  triggerClassName?: string
}

interface MenuPosition {
  left: number
  top: number
  width: number
  maxHeight: number
  openAbove: boolean
}

function ChevronIcon({ open }: { open: boolean }): JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-150 ${
        open ? 'rotate-180' : ''
      }`}
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  )
}

function CheckIcon(): JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-3.5 w-3.5 shrink-0"
    >
      <path d="M3.5 8.5l3 3 6-6.5" />
    </svg>
  )
}

const SIZE_CLASSES: Record<NonNullable<SelectProps['size']>, string> = {
  xs: 'h-7 px-2.5 text-[12px]',
  sm: 'h-8 px-3 text-[13px]',
  md: 'h-9 px-3 text-[13px]'
}

/**
 * 原项目风格自定义下拉选择器（替代原生 <select>）：
 * 胶囊感圆角触发器 + Portal 弹层（暖中性表面、hairline 边框、柔和浮层投影、选中对勾），
 * 支持键盘上下/回车/Escape/Home/End、点击外部关闭、滚动与缩放时自动重定位。
 */
export function Select({
  value,
  onChange,
  options,
  ariaLabel,
  placeholder = '请选择',
  disabled = false,
  size = 'md',
  block = false,
  className = '',
  triggerClassName = ''
}: SelectProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState(-1)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const selectedIndex = useMemo(
    () => options.findIndex((option) => option.value === value),
    [options, value]
  )
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined

  const computePosition = useCallback((): void => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const gap = 6
    const viewportHeight = window.innerHeight
    const viewportWidth = window.innerWidth
    const spaceBelow = viewportHeight - rect.bottom - gap - 8
    const spaceAbove = rect.top - gap - 8
    const openAbove = spaceBelow < 180 && spaceAbove > spaceBelow
    const maxHeight = Math.max(120, Math.min(288, openAbove ? spaceAbove : spaceBelow))
    const width = Math.max(rect.width, 148)
    const left = Math.min(Math.max(8, rect.left), Math.max(8, viewportWidth - width - 8))
    const top = openAbove ? Math.max(8, rect.top - gap - maxHeight) : rect.bottom + gap
    setPosition({ left, top, width, maxHeight, openAbove })
  }, [])

  const close = useCallback((restoreFocus = false): void => {
    setOpen(false)
    setHighlighted(-1)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  const openMenu = useCallback((): void => {
    if (disabled) return
    computePosition()
    setHighlighted(selectedIndex >= 0 ? selectedIndex : 0)
    setOpen(true)
  }, [computePosition, disabled, selectedIndex])

  useLayoutEffect(() => {
    if (open) computePosition()
  }, [open, computePosition])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target)) return
      if (menuRef.current?.contains(target)) return
      close()
    }
    const handleKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close(true)
      }
    }
    const handleReposition = (): void => computePosition()
    document.addEventListener('mousedown', handlePointerDown, true)
    document.addEventListener('keydown', handleKey, true)
    window.addEventListener('resize', handleReposition)
    window.addEventListener('scroll', handleReposition, true)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKey, true)
      window.removeEventListener('resize', handleReposition)
      window.removeEventListener('scroll', handleReposition, true)
    }
  }, [close, computePosition, open])

  const selectOption = (index: number): void => {
    const option = options[index]
    if (!option) return
    onChange(option.value)
    close(true)
  }

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (disabled) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!open) {
        openMenu()
        return
      }
      const direction = event.key === 'ArrowUp' ? -1 : 1
      const next = Math.min(
        options.length - 1,
        Math.max(0, (highlighted < 0 ? selectedIndex : highlighted) + direction)
      )
      setHighlighted(next)
    } else if (event.key === 'Home' && open) {
      event.preventDefault()
      setHighlighted(0)
    } else if (event.key === 'End' && open) {
      event.preventDefault()
      setHighlighted(options.length - 1)
    }
  }

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlighted((current) => Math.min(options.length - 1, Math.max(0, current + 1)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlighted((current) => Math.max(0, current - 1))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setHighlighted(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setHighlighted(options.length - 1)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (highlighted >= 0) selectOption(highlighted)
    } else if (event.key === 'Tab') {
      close()
    }
  }

  const menuStyle: CSSProperties | undefined = position
    ? {
        position: 'fixed',
        left: position.left,
        top: position.top,
        width: position.width,
        maxHeight: position.maxHeight,
        zIndex: 1200
      }
    : undefined

  return (
    <div className={`${block ? 'w-full' : 'inline-flex'} min-w-0 ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onTriggerKeyDown}
        className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-[12px] border border-hairline bg-surface text-left text-ink shadow-xs transition-[background-color,border-color,box-shadow] outline-none hover:border-hairline-strong hover:bg-hover focus-visible:border-hairline-strong focus-visible:ring-2 focus-visible:ring-hairline disabled:cursor-not-allowed disabled:opacity-45 ${
          SIZE_CLASSES[size]
        } ${open ? 'border-hairline-strong bg-hover ring-2 ring-hairline' : ''} ${triggerClassName}`}
      >
        <span
          className={`min-w-0 flex-1 truncate ${selected ? 'text-ink' : 'text-subtle-ink'}`}
        >
          {selected ? selected.label : placeholder}
        </span>
        <ChevronIcon open={open} />
      </button>
      {open && menuStyle
        ? createPortal(
            <div
              ref={menuRef}
              role="listbox"
              aria-label={ariaLabel}
              tabIndex={-1}
              style={menuStyle}
              onKeyDown={onMenuKeyDown}
              className="ds-pop-in overflow-y-auto overscroll-contain rounded-2xl border border-hairline bg-surface p-1.5 shadow-ds-pop outline-none"
            >
              {options.length === 0 ? (
                <div className="px-2.5 py-2 text-[12px] text-muted">暂无可选项</div>
              ) : (
                options.map((option, index) => {
                  const isSelected = option.value === value
                  const isHighlighted = index === highlighted
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlighted(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => selectOption(index)}
                      className={`flex min-h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[13px] transition-colors outline-none ${
                        isSelected ? 'font-medium text-ink' : 'text-ink-2'
                      } ${isHighlighted || isSelected ? 'bg-active' : 'hover:bg-hover'}`}
                    >
                      <span className="min-w-0 flex-1 truncate">{option.label}</span>
                      {isSelected ? (
                        <span className="ds-check-in text-ink">
                          <CheckIcon />
                        </span>
                      ) : null}
                    </button>
                  )
                })
              )}
            </div>,
            document.body
          )
        : null}
    </div>
  )
}
