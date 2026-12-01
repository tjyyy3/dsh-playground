import icon from '../../../icon.svg';
import { h } from './react.js';

export function PlaygroundIcon({ size = 20 }) {
  return h('img', { src: icon, width: size, height: size, alt: '' });
}
