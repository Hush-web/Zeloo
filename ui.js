(function () {
  const TOAST_TYPES = ["success", "error", "warning", "info"];
  const TOAST_ICONS = {
    success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="m8 12 2.5 2.5L16 9"></path></svg>',
    error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="m9 9 6 6M15 9l-6 6"></path></svg>',
    warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"></path><path d="M12 9v4M12 17h.01"></path></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 11v5M12 8h.01"></path></svg>'
  };

  function toastRoot() {
    let root = document.getElementById("zeloToastRoot");
    if (!root) {
      root = document.createElement("div");
      root.id = "zeloToastRoot";
      root.className = "zelo-toast-root";
      root.setAttribute("aria-live", "polite");
      root.setAttribute("aria-atomic", "false");
      document.body.appendChild(root);
    }
    return root;
  }

  function showToast(message, type = "info", duration = 4000) {
    const safeType = TOAST_TYPES.includes(type) ? type : "info";
    const toast = document.createElement("div");
    toast.className = `zelo-toast zelo-toast-${safeType}`;
    toast.setAttribute("role", safeType === "error" ? "alert" : "status");
    toast.setAttribute("tabindex", "0");

    const icon = document.createElement("span");
    icon.className = "zelo-toast-icon";
    icon.innerHTML = TOAST_ICONS[safeType];

    const text = document.createElement("span");
    text.className = "zelo-toast-message";
    text.textContent = String(message ?? "");

    const close = document.createElement("button");
    close.type = "button";
    close.className = "zelo-toast-close";
    close.setAttribute("aria-label", "Dismiss notification");
    close.textContent = "×";

    toast.append(icon, text, close);
    toastRoot().appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("is-visible"));

    let removed = false;
    let timer = null;
    const dismiss = () => {
      if (removed) return;
      removed = true;
      if (timer) clearTimeout(timer);
      toast.classList.remove("is-visible");
      toast.classList.add("is-leaving");
      setTimeout(() => toast.remove(), 180);
    };

    toast.addEventListener("click", dismiss);
    close.addEventListener("click", event => {
      event.stopPropagation();
      dismiss();
    });
    toast.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        dismiss();
      }
    });

    if (Number(duration) > 0) timer = setTimeout(dismiss, Number(duration));
    return dismiss;
  }

  let activeConfirm = null;

  function showConfirm(options = {}) {
    const settings = Object.assign({
      title: "Please confirm",
      message: "",
      confirmText: "Confirm",
      cancelText: "Cancel",
      danger: false
    }, options || {});

    return new Promise(resolve => {
      if (activeConfirm) activeConfirm(false);

      const previousFocus = document.activeElement;
      const overlay = document.createElement("div");
      overlay.className = "zelo-confirm-overlay";

      const card = document.createElement("div");
      card.className = "zelo-confirm-card";
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-modal", "true");

      const title = document.createElement("h2");
      title.className = "zelo-confirm-title";
      title.textContent = String(settings.title || "Please confirm");

      const message = document.createElement("p");
      message.className = "zelo-confirm-message";
      message.textContent = String(settings.message || "");
      message.hidden = !settings.message;

      const actions = document.createElement("div");
      actions.className = "zelo-confirm-actions";

      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "zelo-confirm-btn zelo-confirm-cancel";
      cancel.textContent = String(settings.cancelText || "Cancel");

      const confirm = document.createElement("button");
      confirm.type = "button";
      confirm.className = `zelo-confirm-btn zelo-confirm-primary${settings.danger ? " is-danger" : ""}`;
      confirm.textContent = String(settings.confirmText || "Confirm");

      let settled = false;
      const close = result => {
        if (settled) return;
        settled = true;
        activeConfirm = null;
        document.removeEventListener("keydown", onKeyDown);
        overlay.classList.remove("is-visible");
        document.body.classList.remove("zelo-modal-open");
        setTimeout(() => overlay.remove(), 160);
        if (previousFocus && typeof previousFocus.focus === "function") {
          previousFocus.focus();
        }
        resolve(result);
      };

      const onKeyDown = event => {
        if (event.key === "Escape") {
          event.preventDefault();
          close(false);
          return;
        }
        if (event.key === "Tab") {
          const buttons = [cancel, confirm];
          const index = buttons.indexOf(document.activeElement);
          const next = event.shiftKey
            ? (index <= 0 ? buttons.length - 1 : index - 1)
            : (index >= buttons.length - 1 ? 0 : index + 1);
          event.preventDefault();
          buttons[next].focus();
        }
      };

      cancel.addEventListener("click", () => close(false));
      confirm.addEventListener("click", () => close(true));
      overlay.addEventListener("click", event => {
        if (event.target === overlay) close(false);
      });
      document.addEventListener("keydown", onKeyDown);

      actions.append(cancel, confirm);
      card.append(title, message, actions);
      overlay.appendChild(card);
      document.body.appendChild(overlay);
      document.body.classList.add("zelo-modal-open");
      activeConfirm = close;
      requestAnimationFrame(() => overlay.classList.add("is-visible"));
      setTimeout(() => (settings.danger ? cancel : confirm).focus(), 50);
    });
  }

  let activePrompt = null;

  function showPrompt(options = {}) {
    const settings = Object.assign({
      title: "Enter value",
      message: "",
      label: "",
      placeholder: "",
      value: "",
      inputMode: "text",
      autocomplete: "off",
      maxLength: 200,
      confirmText: "Confirm",
      cancelText: "Cancel",
      validate: null
    }, options || {});

    return new Promise(resolve => {
      if (activePrompt) activePrompt(null);

      const previousFocus = document.activeElement;
      const overlay = document.createElement("div");
      overlay.className = "zelo-confirm-overlay";

      const card = document.createElement("div");
      card.className = "zelo-confirm-card";
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-modal", "true");

      const title = document.createElement("h2");
      title.className = "zelo-confirm-title";
      title.textContent = String(settings.title || "Enter value");

      const message = document.createElement("p");
      message.className = "zelo-confirm-message";
      message.textContent = String(settings.message || "");
      message.hidden = !settings.message;

      const field = document.createElement("label");
      field.className = "zelo-confirm-field";

      const label = document.createElement("span");
      label.className = "zelo-confirm-label";
      label.textContent = String(settings.label || "Value");
      label.hidden = !settings.label;

      const input = document.createElement("input");
      input.type = "text";
      input.className = "zelo-confirm-input";
      input.inputMode = String(settings.inputMode || "text");
      input.autocomplete = String(settings.autocomplete || "off");
      input.maxLength = Math.max(1, Number(settings.maxLength) || 200);
      input.placeholder = String(settings.placeholder || "");
      input.value = String(settings.value || "");

      const error = document.createElement("p");
      error.className = "zelo-confirm-error";
      error.hidden = true;

      const actions = document.createElement("div");
      actions.className = "zelo-confirm-actions";

      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "zelo-confirm-btn zelo-confirm-cancel";
      cancel.textContent = String(settings.cancelText || "Cancel");

      const confirm = document.createElement("button");
      confirm.type = "button";
      confirm.className = "zelo-confirm-btn zelo-confirm-primary";
      confirm.textContent = String(settings.confirmText || "Confirm");

      let settled = false;
      const close = result => {
        if (settled) return;
        settled = true;
        activePrompt = null;
        document.removeEventListener("keydown", onKeyDown);
        overlay.classList.remove("is-visible");
        document.body.classList.remove("zelo-modal-open");
        setTimeout(() => overlay.remove(), 160);
        if (previousFocus && typeof previousFocus.focus === "function") {
          previousFocus.focus();
        }
        resolve(result);
      };

      const submit = () => {
        const value = input.value.trim();
        const validation = typeof settings.validate === "function"
          ? String(settings.validate(value) || "")
          : "";
        if (validation) {
          error.textContent = validation;
          error.hidden = false;
          input.focus();
          return;
        }
        close(value);
      };

      const onKeyDown = event => {
        if (event.key === "Escape") {
          event.preventDefault();
          close(null);
          return;
        }
        if (event.key === "Enter" && document.activeElement !== cancel) {
          event.preventDefault();
          submit();
        }
      };

      input.addEventListener("input", () => {
        error.hidden = true;
      });
      cancel.addEventListener("click", () => close(null));
      confirm.addEventListener("click", submit);
      overlay.addEventListener("click", event => {
        if (event.target === overlay) close(null);
      });
      document.addEventListener("keydown", onKeyDown);

      field.append(label, input, error);
      actions.append(cancel, confirm);
      card.append(title, message, field, actions);
      overlay.appendChild(card);
      document.body.appendChild(overlay);
      document.body.classList.add("zelo-modal-open");
      activePrompt = close;
      requestAnimationFrame(() => overlay.classList.add("is-visible"));
      setTimeout(() => {
        input.focus();
        input.select();
      }, 50);
    });
  }

  function friendlyError(error, fallback = "Something went wrong. Please try again.") {
    const raw = typeof error === "string" ? error : (error && error.message) || "";
    console.error("Zelo error:", error);
    const message = String(raw).toLowerCase();

    if (!message.trim()) return fallback;
    if (/invalid login credentials|invalid credentials/.test(message)) return "Incorrect email or password.";
    if (/email not confirmed/.test(message)) return "Please confirm your email address before signing in.";
    if (/user already registered|already been registered/.test(message)) return "An account with this email already exists. Try signing in.";
    if (/password should be at least|password.*too short/.test(message)) return "Password must be at least 6 characters.";
    if (/auth session missing|jwt|token.*expired|refresh token|session.*expired/.test(message)) return "Your session has expired. Please sign in again.";
    if (/failed to fetch|networkerror|network error|load failed|network request failed/.test(message)) return "Network problem. Check your connection and try again.";
    if (/schema cache|could not find.*column|column .* does not exist|relation .* does not exist|could not find the table/.test(message)) return "This feature is not available yet. Please contact Zelo support.";
    if (/row-level security|permission denied|not authorized|unauthorized|\b403\b/.test(message)) return "You do not have permission to do that.";
    if (/duplicate key|already exists/.test(message)) return "That record already exists.";
    if (/payload too large|file.*too large|exceeded.*size|maximum.*size/.test(message)) return "That file is too large. Please choose a smaller file.";
    if (/invalid input syntax|invalid.*value/.test(message)) return "One of the details entered is invalid. Please check and try again.";
    if (/null value|not-null|required/.test(message)) return "Please fill in all required fields.";
    if (/rate limit|too many requests/.test(message)) return "Too many attempts. Please wait a moment and try again.";
    if (/checkout service is not configured/.test(message)) return "Checkout is temporarily unavailable. Please try again later.";
    if (/checkout failed|invalid total/.test(message)) return "Checkout could not be completed. You have not been charged.";
    if (/store is no longer available|no longer matches/.test(message)) return "Your bag no longer matches this store. Please refresh and try again.";
    if (/closed right now|closed now/.test(message)) return "This store is closed right now. Please try again during their working hours.";
    if (/rider.*phone|phone.*rider/.test(message)) return "Enter a valid rider phone number.";
    if (/account number/.test(message)) return "Enter a valid 10-digit account number.";

    return fallback;
  }

  window.showToast = showToast;
  window.showConfirm = showConfirm;
  window.showPrompt = showPrompt;
  window.friendlyError = friendlyError;
})();
