// What Recipe Box says to the model besides the page: its questions and its replies to tool calls.
// They're markdown files in .opencode/messages, beside the agents, one `##` section per message.

import readerText from "../../.opencode/messages/reader.md?raw";
import taggerText from "../../.opencode/messages/tagger.md?raw";

/** A message by its heading, with each `{word}` in it filled in. */
export type Say = (heading: string, words?: Record<string, string>) => string;

export function messages(markdown: string): Say {
  const sections = new Map<string, string>();
  for (const section of markdown.split(/^## /m).slice(1)) {
    const end = section.indexOf("\n");
    sections.set(section.slice(0, end).trim(), section.slice(end + 1).trim());
  }
  return (heading, words = {}) => {
    const text = sections.get(heading);
    if (text === undefined) throw new Error(`There's no message "${heading}"`);
    return text.replace(/\{(\w+)\}/g, (_, word: string) => {
      if (!(word in words)) throw new Error(`The message "${heading}" needs {${word}}`);
      return words[word];
    });
  };
}

export const reader = messages(readerText);
export const tagger = messages(taggerText);
