import { createElement, useId } from 'react';
import { createUiKit } from '../../lib/ui/uiKit.js';

const render = (tag, props, children) =>
  createElement(tag, props, ...(Array.isArray(children) ? children : [children]));
const reportError = (error) => {
  queueMicrotask(() => {
    throw error;
  });
};
const kit = createUiKit(render, reportError, () => {
  throw new Error('Fields must use the labeled UI components.');
});

export const Button = (props) => kit.button(props);
export const Actions = (props) => kit.actions(props);
export const Stack = (props) => kit.stack(props);
export const Card = (props) => kit.card(props);
export const Group = (props) => kit.group(props);
export const Notice = (props) => kit.notice(props);
export const Progress = (props) => kit.progress(props);
export const Form = ({ onError = reportError, ...props }) =>
  createUiKit(render, onError).form(props);

export function Field(props) {
  const id = useId();
  return kit.field({ ...props, id: props.id || id });
}
export function Select(props) {
  const id = useId();
  return kit.select({ ...props, id: props.id || id });
}
export function Toggle(props) {
  const id = useId();
  return kit.toggle({ ...props, id: props.id || id });
}
