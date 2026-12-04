import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isMod } from '../platform';
import { closeMenu, finishDialog, useStore } from '../store';

export function MenuHost() {
  const s = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const menu = s.menu;

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({
      x: Math.max(4, Math.min(menu.x, window.innerWidth - r.width - 4)),
      y: Math.max(4, Math.min(menu.y, window.innerHeight - r.height - 4)),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeMenu();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeMenu();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', closeMenu);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', closeMenu);
    };
  }, [menu]);

  if (!menu) return null;
  return (
    <div
      class="menu"
      ref={ref}
      style={{ left: `${pos?.x ?? menu.x}px`, top: `${pos?.y ?? menu.y}px`, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.items.map((item, i) => {
        if (item.separator) return <div key={i} class="menu-sep" />;
        if (item.colors) {
          return (
            <div key={i} class="menu-colors">
              {item.colors.map((c) => (
                <button
                  key={c.value}
                  class={'swatch' + (c.current ? ' current' : '')}
                  style={{ background: c.value }}
                  onClick={() => {
                    closeMenu();
                    c.pick();
                  }}
                />
              ))}
            </div>
          );
        }
        return (
          <button
            key={i}
            class={'menu-item' + (item.danger ? ' danger' : '')}
            disabled={item.disabled}
            onClick={() => {
              closeMenu();
              item.action?.();
            }}
          >
            <span>{item.label}</span>
            {item.hint && <span class="menu-hint">{item.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function DialogHost() {
  const s = useStore();
  if (!s.dialog) return null;
  // key: jeder Dialog bekommt frische Felder
  return <DialogForm key={s.dialog.id} dialog={s.dialog} />;
}

function DialogForm({ dialog }: { dialog: NonNullable<ReturnType<typeof useStore>['dialog']> }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(dialog.fields.map((f) => [f.key, f.value])));
  const formRef = useRef<HTMLFormElement>(null);

  useLayoutEffect(() => {
    const first = formRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    if (first) {
      first.focus();
      first.select();
    } else formRef.current?.querySelector<HTMLButtonElement>('button[type=submit]')?.focus();
  }, []);

  const submit = (e?: Event): void => {
    e?.preventDefault();
    finishDialog(values);
  };

  return (
    <div class="overlay" onMouseDown={(e) => e.target === e.currentTarget && finishDialog(null)}>
      <form
        class="dialog"
        ref={formRef}
        onSubmit={submit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            finishDialog(null);
          } else if (e.key === 'Enter' && isMod(e)) submit(e);
        }}
      >
        <h2>{dialog.title}</h2>
        {dialog.text && <p class="dialog-text">{dialog.text}</p>}
        {dialog.fields.map((f) => (
          <label key={f.key} class="field">
            <span>{f.label}</span>
            {f.multiline ? (
              <textarea
                class={f.mono ? 'mono' : ''}
                rows={3}
                placeholder={f.placeholder}
                value={values[f.key] ?? ''}
                onInput={(e) => setValues((v) => ({ ...v, [f.key]: (e.currentTarget as HTMLTextAreaElement).value }))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !isMod(e)) submit(e);
                }}
              />
            ) : (
              <input
                class={f.mono ? 'mono' : ''}
                placeholder={f.placeholder}
                value={values[f.key] ?? ''}
                onInput={(e) => setValues((v) => ({ ...v, [f.key]: (e.currentTarget as HTMLInputElement).value }))}
              />
            )}
          </label>
        ))}
        {dialog.fields.some((f) => f.multiline) && <p class="dialog-note">Enter speichert · Umschalt+Enter neue Zeile</p>}
        <div class="dialog-buttons">
          {dialog.fields.length > 0 || dialog.danger || dialog.cancel ? (
            <button type="button" class="btn" onClick={() => finishDialog(null)}>
              Abbrechen
            </button>
          ) : null}
          <button type="submit" class={'btn ' + (dialog.danger ? 'danger' : 'primary')}>
            {dialog.okLabel ?? 'OK'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ToastHost() {
  const s = useStore();
  if (!s.toast) return null;
  return (
    <div class="toast" key={s.toast.id}>
      {s.toast.text}
    </div>
  );
}
