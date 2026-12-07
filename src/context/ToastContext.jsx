import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

const ToastContext = createContext({ notify: () => {}, confirm: () => {} });

let seq = 0;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const dismiss = useCallback((id) => {
    setToasts((t) => t.filter((x) => x.id !== id));
    const tm = timers.current.get(id);
    if (tm) {
      clearTimeout(tm);
      timers.current.delete(id);
    }
  }, []);

  const notify = useCallback(
    (message) => {
      const id = ++seq;
      setToasts((t) => [...t.slice(-2), { id, message }]);
      const tm = setTimeout(() => dismiss(id), 2600);
      timers.current.set(id, tm);
    },
    [dismiss]
  );

  /* Confirmation toast with Confirm / Cancel actions */
  const confirm = useCallback(
    (message, onConfirm) => {
      const id = ++seq;
      setToasts((t) => [...t.slice(-2), { id, message, actions: true }]);
      const tm = setTimeout(() => dismiss(id), 6000);
      timers.current.set(id, tm);
      confirmCallbacks.current.set(id, onConfirm);
    },
    [dismiss]
  );

  const confirmCallbacks = useRef(new Map());

  const runAction = useCallback(
    (id, confirmed) => {
      const cb = confirmCallbacks.current.get(id);
      if (cb) {
        confirmCallbacks.current.delete(id);
        if (confirmed) cb();
      }
      dismiss(id);
    },
    [dismiss]
  );

  const value = useMemo(() => ({ notify, confirm }), [notify, confirm]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite" aria-atomic="true">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span className="toast__dot" aria-hidden="true">{t.actions ? "⚠️" : "✓"}</span>
            <span className="toast__msg">{t.message}</span>
            {t.actions && (
              <span className="toast__actions">
                <button className="toast__btn toast__btn--yes" onClick={() => runAction(t.id, true)}>
                  Confirm
                </button>
                <button className="toast__btn toast__btn--no" onClick={() => runAction(t.id, false)}>
                  Cancel
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
