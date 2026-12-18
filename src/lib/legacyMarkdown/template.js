import { splitFrontmatter } from './frontmatter.js';
import { formatDate } from '../shared/calendar.js';

/**
 * Expand date, time, title, path, Markdown body, and raw frontmatter placeholders in a template string.
 * {{date:FORMAT}} and {{time:FORMAT}} accept custom local-time formats.
 * @param {string} text - The template string containing placeholders to expand.
 * @param {string} title - The title to insert into the template.
 * @param {{path?:string,content?:string,vars?:Record<string,string>,properties?:boolean,cursor?:boolean}} [context] - path/content of the target note; vars supplies custom {{name}} values; properties=false blanks {{properties}}; cursor=true keeps the {{cursor}} marker.
 * @returns {string} - The resulting string with all placeholders expanded.
 */
export function fillTemplate(
  text,
  title,
  { path = '', content = '', vars = {}, properties = true, cursor = false } = {}
) {
  const now = new Date();
  const metadata = splitFrontmatter(content);
  const values = {
    title,
    path,
    content: metadata.body,
    properties: properties ? (metadata.raw ?? '') : '',
    cursor: cursor ? '{{cursor}}' : '',
  };
  const defaults = { date: 'YYYY-MM-DD', time: 'HH:mm' };
  return text.replace(
    /{{(?:(date|time)(?::([^}]*))?|(title|path|content|properties|cursor)|([A-Za-z_][\w-]*))}}/g,
    (match, clock, format, key, custom) => {
      if (clock) {
        return formatDate(now, format?.trim() || defaults[clock]);
      }
      if (key) {
        return values[key];
      }
      return Object.hasOwn(vars, custom) ? vars[custom] : match;
    }
  );
}
