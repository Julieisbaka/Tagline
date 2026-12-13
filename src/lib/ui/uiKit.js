/**
 * Shared UI factories. The function is self-contained so the same implementation
 * can initialize opaque-origin extension surfaces without exposing app modules.
 */
export function createUiKit(render, reportError, nextId) {
  const text = (value) => {
    if (typeof value !== 'string' || !value.trim()) {
      throw new TypeError('A nonempty label is required.');
    }
    return value;
  };
  const element = (tag, className, children = [], props = {}) =>
    render(
      tag,
      { ...props, className: [className, props.className || ''].filter(Boolean).join(' ') },
      children
    );
  const field = (options, tag, props) => {
    const id = options.id || nextId();
    const descriptionId = `${id}-description`;
    const control = element(tag, '', props.children || [], {
      ...props,
      id,
      name: options.name === undefined ? undefined : text(options.name),
      disabled: !!options.disabled,
      required: !!options.required,
      'aria-describedby': options.description ? descriptionId : undefined,
      onChange: options.onChange
        ? (event) =>
            options.onChange(
              event.target.type === 'checkbox' ? event.target.checked : event.target.value
            )
        : undefined,
    });
    return element(
      'label',
      options.type === 'checkbox' ? 'tl-field tl-toggle' : 'tl-field',
      [
        element('span', '', [text(options.label)]),
        control,
        ...(options.description
          ? [element('small', '', [String(options.description)], { id: descriptionId })]
          : []),
      ],
      { htmlFor: id }
    );
  };
  const valueProps = (options, key, fallback) =>
    options.onChange
      ? { [key]: options[key] ?? fallback }
      : { [key === 'checked' ? 'defaultChecked' : 'defaultValue']: options[key] ?? fallback };
  const fail = (error) => reportError(error);
  return Object.freeze({
    button: ({
      label,
      variant = 'default',
      onClick,
      disabled = false,
      type = 'button',
      ...props
    }) => {
      if (!['default', 'primary', 'danger'].includes(variant)) {
        throw new TypeError('Unknown button variant.');
      }
      if (!['button', 'submit', 'reset'].includes(type)) {
        throw new TypeError('Unknown button type.');
      }
      return element('button', variant === 'default' ? '' : variant, [text(label)], {
        ...props,
        type,
        disabled,
        onClick,
      });
    },
    field: (options) => {
      const { type = 'text' } = options;
      if (
        !['text', 'number', 'search', 'email', 'url', 'password', 'textarea', 'color'].includes(
          type
        )
      ) {
        throw new TypeError('Unknown field type.');
      }
      const props = {
        ...valueProps(options, 'value', ''),
        ...(type === 'textarea' ? {} : { type }),
      };
      for (const key of [
        'min',
        'max',
        'step',
        'maxLength',
        'placeholder',
        'rows',
        'autoComplete',
      ]) {
        if (options[key] !== undefined) {
          props[key] = options[key];
        }
      }
      return field(options, type === 'textarea' ? 'textarea' : 'input', props);
    },
    select: (options) =>
      field(options, 'select', {
        ...valueProps(options, 'value', ''),
        children: options.options.map((option) =>
          element('option', '', [text(option.label)], {
            value: String(option.value),
            key: String(option.value),
          })
        ),
      }),
    toggle: (options) =>
      field({ ...options, type: 'checkbox' }, 'input', {
        type: 'checkbox',
        ...valueProps(options, 'checked', false),
      }),
    stack: ({ children = [], ...props } = {}) => element('div', 'tl-stack', children, props),
    actions: ({ children = [], ...props } = {}) => element('div', 'tl-actions', children, props),
    form: ({ children = [], onSubmit, ...props }) => {
      if (typeof onSubmit !== 'function') {
        throw new TypeError('A submit handler is required.');
      }
      return element('form', 'tl-stack', children, {
        ...props,
        onSubmit: (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          if (form.reportValidity()) {
            try {
              Promise.resolve(onSubmit(new FormData(form), form)).catch(fail);
            } catch (error) {
              fail(error);
            }
          }
        },
      });
    },
    card: ({ title, children = [] }) =>
      element('section', 'tl-card', [
        element('h3', '', [text(title)]),
        element('div', 'tl-stack', children),
      ]),
    group: ({ label, children = [] }) =>
      element('fieldset', 'tl-card tl-stack', [
        element('legend', '', [text(label)]),
        ...(Array.isArray(children) ? children : [children]),
      ]),
    notice: ({ text: message, tone = 'info' }) => {
      if (!['info', 'warning', 'error'].includes(tone)) {
        throw new TypeError('Unknown notice tone.');
      }
      return element('p', 'tl-notice', [text(message)], {
        'data-tone': tone,
        role: tone === 'error' ? 'alert' : 'status',
      });
    },
    progress: ({ label, value, max = 100 }) => {
      if (
        !Number.isFinite(max) ||
        max <= 0 ||
        (value !== undefined && (!Number.isFinite(value) || value < 0 || value > max))
      ) {
        throw new TypeError('Invalid progress range.');
      }
      return element('progress', 'tl-progress', [], { 'aria-label': text(label), value, max });
    },
  });
}

export function renderDomUi(tag, props, children) {
  const element = document.createElement(tag);
  const deferred = [];
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || key === 'children' || key === 'key') {
      continue;
    }
    if (key.startsWith('on') && typeof value === 'function') {
      const type =
        key === 'onChange' && ['input', 'textarea'].includes(tag) && props.type !== 'checkbox'
          ? 'input'
          : key.slice(2).toLowerCase();
      element.addEventListener(type, value);
    } else if (key === 'defaultValue' || key === 'value') {
      deferred.push(() => {
        element.value = value;
      });
    } else if (key === 'defaultChecked') {
      element.checked = value;
    } else if (key.startsWith('aria-') || key.startsWith('data-')) {
      element.setAttribute(key, String(value));
    } else {
      element[key] = value;
    }
  }
  element.append(...children);
  deferred.forEach((apply) => apply());
  return element;
}
