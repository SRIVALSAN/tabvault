export type StructuredStreamEvent =
  | { type: 'field_delta'; field: string; value: string }
  | { type: 'field_complete'; field: string; value: unknown }
  | { type: 'completed'; rawResponse: string }
  | { type: 'error'; message: string };

type ParserState =
  | 'BEFORE_OBJECT'
  | 'EXPECT_KEY_OR_END'
  | 'IN_KEY'
  | 'EXPECT_COLON'
  | 'EXPECT_VALUE'
  | 'IN_STRING_VALUE'
  | 'IN_ARRAY'
  | 'IN_ARRAY_STRING'
  | 'IN_ARRAY_OBJECT'
  | 'IN_ARRAY_NUMBER'
  | 'IN_PRIMITIVE_VALUE'
  | 'EXPECT_COMMA_OR_END'
  | 'DONE';

/**
 * Character-by-character incremental JSON object parser for structured streaming.
 * Handles chunks splitting keys, strings, arrays, numbers, and escape sequences
 * without exposing raw JSON fragments to the UI.
 */
export class IncrementalJsonStreamParser {
  private state: ParserState = 'BEFORE_OBJECT';
  private rawBuffer = '';
  private currentKey = '';
  private stringBuffer = '';
  private arrayItems: unknown[] = [];
  private arrayObjectBuffer = '';
  private arrayObjectInString = false;
  private arrayNumberBuffer = '';
  private primitiveBuffer = '';
  private escaping = false;
  private unicodeRemaining = 0;
  private unicodeHex = '';
  private nestedDepth = 0;

  push(chunk: string): StructuredStreamEvent[] {
    const events: StructuredStreamEvent[] = [];
    this.rawBuffer += chunk;

    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];

      if (this.state === 'DONE') {
        continue;
      }

      if (this.state === 'BEFORE_OBJECT') {
        if (ch === '{') {
          this.state = 'EXPECT_KEY_OR_END';
        }
        continue;
      }

      if (this.state === 'EXPECT_KEY_OR_END') {
        if (isWhitespace(ch)) continue;
        if (ch === '}') {
          this.state = 'DONE';
          continue;
        }
        if (ch === '"') {
          this.currentKey = '';
          this.resetEscape();
          this.state = 'IN_KEY';
          continue;
        }
        events.push({ type: 'error', message: `Unexpected character "${ch}" while expecting key.` });
        this.state = 'DONE';
        return events;
      }

      if (this.state === 'IN_KEY') {
        const res = this.consumeStringChar(ch);
        if (res.done) {
          this.state = 'EXPECT_COLON';
        } else if (res.char !== null) {
          this.currentKey += res.char;
        }
        continue;
      }

      if (this.state === 'EXPECT_COLON') {
        if (isWhitespace(ch)) continue;
        if (ch === ':') {
          this.state = 'EXPECT_VALUE';
          continue;
        }
        events.push({ type: 'error', message: `Unexpected character "${ch}" after key "${this.currentKey}".` });
        this.state = 'DONE';
        return events;
      }

      if (this.state === 'EXPECT_VALUE') {
        if (isWhitespace(ch)) continue;
        if (ch === '"') {
          this.stringBuffer = '';
          this.resetEscape();
          this.state = 'IN_STRING_VALUE';
          continue;
        }
        if (ch === '[') {
          this.arrayItems = [];
          this.state = 'IN_ARRAY';
          continue;
        }
        if (ch === '{') {
          this.nestedDepth = 1;
          this.primitiveBuffer = '{';
          this.state = 'IN_PRIMITIVE_VALUE';
          continue;
        }
        this.primitiveBuffer = ch;
        this.state = 'IN_PRIMITIVE_VALUE';
        continue;
      }

      if (this.state === 'IN_STRING_VALUE') {
        const res = this.consumeStringChar(ch);
        if (res.done) {
          events.push({
            type: 'field_complete',
            field: this.currentKey,
            value: this.stringBuffer,
          });
          this.state = 'EXPECT_COMMA_OR_END';
        } else if (res.char !== null) {
          this.stringBuffer += res.char;
          events.push({
            type: 'field_delta',
            field: this.currentKey,
            value: res.char,
          });
        }
        continue;
      }

      if (this.state === 'IN_ARRAY') {
        if (isWhitespace(ch) || ch === ',') continue;
        if (ch === '"') {
          this.stringBuffer = '';
          this.resetEscape();
          this.state = 'IN_ARRAY_STRING';
          continue;
        }
        if (ch === '{') {
          this.nestedDepth = 1;
          this.arrayObjectBuffer = '{';
          this.arrayObjectInString = false;
          this.resetEscape();
          this.state = 'IN_ARRAY_OBJECT';
          continue;
        }
        if ((ch >= '0' && ch <= '9') || ch === '-') {
          this.arrayNumberBuffer = ch;
          this.state = 'IN_ARRAY_NUMBER';
          continue;
        }
        if (ch === ']') {
          events.push({
            type: 'field_complete',
            field: this.currentKey,
            value: [...this.arrayItems],
          });
          this.state = 'EXPECT_COMMA_OR_END';
          continue;
        }
        continue;
      }

      if (this.state === 'IN_ARRAY_OBJECT') {
        this.arrayObjectBuffer += ch;
        if (this.arrayObjectInString) {
          if (this.escaping) {
            this.escaping = false;
          } else if (ch === '\\') {
            this.escaping = true;
          } else if (ch === '"') {
            this.arrayObjectInString = false;
          }
          continue;
        }
        if (ch === '"') {
          this.arrayObjectInString = true;
          continue;
        }
        if (ch === '{') this.nestedDepth++;
        else if (ch === '}') {
          this.nestedDepth--;
          if (this.nestedDepth === 0) {
            try {
              const parsedObj = JSON.parse(this.arrayObjectBuffer);
              this.arrayItems.push(parsedObj);
              events.push({
                type: 'field_complete',
                field: this.currentKey,
                value: [...this.arrayItems],
              });
            } catch {
              // Ignore malformed nested object; final validation will catch it
            }
            this.state = 'IN_ARRAY';
          }
        }
        continue;
      }

      if (this.state === 'IN_ARRAY_NUMBER') {
        if (ch === ',' || ch === ']' || isWhitespace(ch)) {
          const num = Number(this.arrayNumberBuffer.trim());
          if (this.arrayNumberBuffer.trim() !== '' && Number.isFinite(num)) {
            this.arrayItems.push(num);
            events.push({
              type: 'field_complete',
              field: this.currentKey,
              value: [...this.arrayItems],
            });
          }
          if (ch === ']') {
            this.state = 'EXPECT_COMMA_OR_END';
          } else {
            this.state = 'IN_ARRAY';
          }
          continue;
        }
        this.arrayNumberBuffer += ch;
        continue;
      }

      if (this.state === 'IN_ARRAY_STRING') {
        const res = this.consumeStringChar(ch);
        if (res.done) {
          this.arrayItems.push(this.stringBuffer);
          events.push({
            type: 'field_complete',
            field: this.currentKey,
            value: [...this.arrayItems],
          });
          this.state = 'IN_ARRAY';
        } else if (res.char !== null) {
          this.stringBuffer += res.char;
        }
        continue;
      }

      if (this.state === 'IN_PRIMITIVE_VALUE') {
        if (this.nestedDepth > 0) {
          this.primitiveBuffer += ch;
          if (ch === '{') this.nestedDepth++;
          else if (ch === '}') {
            this.nestedDepth--;
            if (this.nestedDepth === 0) {
              this.state = 'EXPECT_COMMA_OR_END';
            }
          }
          continue;
        }

        if (ch === ',' || ch === '}' || isWhitespace(ch)) {
          const raw = this.primitiveBuffer.trim();
          const parsed = parsePrimitive(raw);
          if (parsed !== undefined) {
            events.push({
              type: 'field_complete',
              field: this.currentKey,
              value: parsed,
            });
          }
          if (ch === ',') {
            this.state = 'EXPECT_KEY_OR_END';
          } else if (ch === '}') {
            this.state = 'DONE';
          } else {
            this.state = 'EXPECT_COMMA_OR_END';
          }
          continue;
        }
        this.primitiveBuffer += ch;
        continue;
      }

      if (this.state === 'EXPECT_COMMA_OR_END') {
        if (isWhitespace(ch)) continue;
        if (ch === ',') {
          this.state = 'EXPECT_KEY_OR_END';
          continue;
        }
        if (ch === '}') {
          this.state = 'DONE';
          continue;
        }
      }
    }

    return events;
  }

  finish(): StructuredStreamEvent {
    const trimmed = extractJsonObject(this.rawBuffer);
    if (!trimmed) {
      return { type: 'error', message: 'Stream ended before receiving a complete JSON response.' };
    }
    return { type: 'completed', rawResponse: trimmed };
  }

  private resetEscape(): void {
    this.escaping = false;
    this.unicodeRemaining = 0;
    this.unicodeHex = '';
  }

  private consumeStringChar(ch: string): { done: boolean; char: string | null } {
    if (this.unicodeRemaining > 0) {
      this.unicodeHex += ch;
      this.unicodeRemaining--;
      if (this.unicodeRemaining === 0) {
        const code = Number.parseInt(this.unicodeHex, 16);
        return { done: false, char: Number.isNaN(code) ? '' : String.fromCharCode(code) };
      }
      return { done: false, char: null };
    }

    if (this.escaping) {
      this.escaping = false;
      switch (ch) {
        case '"':
          return { done: false, char: '"' };
        case '\\':
          return { done: false, char: '\\' };
        case '/':
          return { done: false, char: '/' };
        case 'b':
          return { done: false, char: '\b' };
        case 'f':
          return { done: false, char: '\f' };
        case 'n':
          return { done: false, char: '\n' };
        case 'r':
          return { done: false, char: '\r' };
        case 't':
          return { done: false, char: '\t' };
        case 'u':
          this.unicodeRemaining = 4;
          this.unicodeHex = '';
          return { done: false, char: null };
        default:
          return { done: false, char: ch };
      }
    }

    if (ch === '\\') {
      this.escaping = true;
      return { done: false, char: null };
    }

    if (ch === '"') {
      return { done: true, char: null };
    }

    return { done: false, char: ch };
  }
}

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function parsePrimitive(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  const num = Number(raw);
  if (raw !== '' && Number.isFinite(num)) return num;
  return undefined;
}

/**
 * Extracts the top-level JSON object from a raw response, stripping any
 * surrounding markdown code fences if present.
 */
export function extractJsonObject(raw: string): string {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return '';
  return raw.slice(start, end + 1);
}
