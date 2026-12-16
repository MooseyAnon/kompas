import { Duplex } from 'node:stream';
import { ImapFlow, type ImapFlowOptions } from 'imapflow';

export interface WireMessage {
  uid: number;
  subject?: string;
  from?: string;
  fromName?: string;
  to?: string;
  date: string;
  seen?: boolean;
  structure: string;
  parts: Record<string, Buffer>;
}

function quoted(value: string | undefined): string {
  return value === undefined ? 'NIL' : JSON.stringify(value);
}

function envelope(message: WireMessage): string {
  const address = (email?: string, name?: string) => {
    if (!email) return 'NIL';
    const [user, host] = email.split('@');
    return `((${quoted(name)} NIL ${quoted(user)} ${quoted(host)}))`;
  };
  return (
    `(NIL ${quoted(message.subject)} ${address(message.from, message.fromName)} NIL NIL ` +
    `${address(message.to)} NIL NIL NIL NIL)`
  );
}

function textPart(value: string, type = 'plain') {
  const bytes = Buffer.from(value);
  return {
    bytes,
    structure: `("TEXT" "${type.toUpperCase()}" ("CHARSET" "UTF-8") NIL NIL "8BIT" ${bytes.length} 1)`,
  };
}

export function seedWireMessages(): Record<string, WireMessage[]> {
  const messages = [
    [9, 'INBOX', '2026-01-03', 'Interview next steps', 'Bring portfolio'],
    [30, 'INBOX', '2026-01-02', 'Interview invitation', 'Meeting link'],
    [50, 'INBOX', '2026-01-01', 'Receipt', 'Application received'],
    [1, 'Archive', '2026-01-04', 'Archived interview', 'Archive body'],
    [2, 'Archive/Nested', '2026-01-05', 'Nested interview', 'Child body'],
  ] as const;
  const folders: Record<string, WireMessage[]> = {
    INBOX: [],
    Archive: [],
    'Archive/Nested': [],
    Root: [],
  };
  for (const [uid, folder, day, subject, body] of messages) {
    const text = textPart(body);
    let structure = text.structure;
    const parts: Record<string, Buffer> = { '1': text.bytes };
    if (uid === 9) {
      const html = textPart('<p>Bring portfolio</p>', 'html');
      structure =
        `((${text.structure}${html.structure} "ALTERNATIVE")` +
        '("TEXT" "PLAIN" ("NAME" "brief.txt") NIL NIL "7BIT" 12 1 NIL ("ATTACHMENT" ("FILENAME" "brief.txt"))) "MIXED")';
      delete parts['1'];
      parts['1.1'] = text.bytes;
      parts['1.2'] = html.bytes;
      parts['2'] = Buffer.from('BINARY_FILE!');
    }
    folders[folder].push({
      uid,
      subject,
      from: uid === 50 ? 'robot@example.test' : 'hr@example.test',
      to: 'candidate@example.test',
      date: `${day}T12:00:00.000Z`,
      structure,
      parts,
    });
  }
  return folders;
}

/** In-memory IMAP server: production connector and real ImapFlow serialize/parse all commands. */
export class ImapFixture {
  readonly commands: string[] = [];
  readonly options: ImapFlowOptions[] = [];
  readonly sockets = new Set<Duplex>();
  readonly mailboxes = new Map<string, Record<string, WireMessage[]>>();
  validity = 77;
  authFailure = false;
  connectionError?: string;
  hang?: RegExp;
  malformedSearch = false;
  searchFailure?: 'NO' | 'NO [BADCHARSET]' | 'OK [MESSAGELIMIT 1]';
  omitSearchAnswer = false;
  searchResults?: (criteria: string, folder: string) => number[] | undefined;
  truncateFetch = false;
  fetchPaddingLines = 0;
  readonly metadataUids: number[] = [];
  throttle = false;
  literalOverflow = false;
  omitInternalDate = false;
  privateFailure = 'SYNTHETIC_PRIVATE_RESPONSE';

  mailbox(user = 'first@gmail.com') {
    let folders = this.mailboxes.get(user);
    if (!folders) {
      folders = seedWireMessages();
      this.mailboxes.set(user, folders);
    }
    return folders;
  }

  createClient = (options: ImapFlowOptions): ImapFlow => {
    // Do not retain authentication material even in a test transcript.
    this.options.push({ ...options, auth: undefined });
    return new ImapFlow({
      ...options,
      transport: {
        connect: (_destination, connected) => {
          let buffer = '';
          let literalCommand = '';
          let folder = 'INBOX';
          let user = '';
          const send = (value: string | Buffer) => socket.push(value);
          const socket = new (class extends Duplex {
            setTimeout() {
              return this;
            }
            _read() {}
            _write(
              chunk: Buffer,
              _encoding: BufferEncoding,
              done: (error?: Error) => void,
            ) {
              buffer += chunk.toString();
              let end: number;
              while ((end = buffer.indexOf('\r\n')) >= 0) {
                const line = buffer.slice(0, end);
                buffer = buffer.slice(end + 2);
                if (/\{\d+\+\}$/.test(line)) {
                  literalCommand += `${line}\r\n`;
                  continue;
                }
                respond(literalCommand + line);
                literalCommand = '';
              }
              done();
            }
          })();
          const respond = (line: string) => {
            const [tag, verb, ...rest] = line.split(' ');
            const args = rest.join(' ');
            if (verb === 'LOGIN') {
              const login = args.match(/^(?:"([^"]+)"|(\S+))/);
              user = login?.[1] ?? login?.[2] ?? '';
              this.commands.push(`${tag} LOGIN [REDACTED]`);
            } else this.commands.push(line);
            if (this.hang?.test(line)) return;
            const ok = () => send(`${tag} OK complete\r\n`);
            if (verb === 'CAPABILITY') {
              send('* CAPABILITY IMAP4rev1 LITERAL+\r\n');
              ok();
            } else if (verb === 'LOGIN') {
              if (this.authFailure)
                send(
                  `${tag} NO [AUTHENTICATIONFAILED] ${this.privateFailure}\r\n`,
                );
              else {
                this.mailbox(user);
                ok();
              }
            } else if (verb === 'LIST' || verb === 'LSUB') {
              const all = args.endsWith('*') || args.endsWith('"*"');
              const entries = [
                ['INBOX', ''],
                ['Archive', '\\Archive'],
                ['Archive/Nested', ''],
                ['Root', '\\Noselect'],
              ];
              const exact = args.match(/(?:"([^"]*)"|(\S+))$/);
              for (const [path, flags] of entries) {
                if (all || path === (exact?.[1] ?? exact?.[2]))
                  send(`* ${verb} (${flags}) "/" "${path}"\r\n`);
              }
              ok();
            } else if (verb === 'EXAMINE') {
              folder = args.replace(/^"|"$/g, '');
              if (!this.mailbox(user)[folder] || folder === 'Root') {
                send(`${tag} NO [NONEXISTENT] missing\r\n`);
                return;
              }
              send(
                `* FLAGS (\\Seen)\r\n* ${this.mailbox(user)[folder].length} EXISTS\r\n` +
                  `* OK [UIDVALIDITY ${this.validity}] validity\r\n* OK [UIDNEXT 10000] next\r\n` +
                  `${tag} OK [READ-ONLY] examined\r\n`,
              );
            } else if (verb === 'UID' && args.startsWith('SEARCH')) {
              if (this.throttle) {
                send(`${tag} NO [LIMIT] ${this.privateFailure}\r\n`);
                return;
              }
              if (this.searchFailure) {
                if (this.searchFailure.startsWith('OK')) send('* SEARCH 9\r\n');
                send(`${tag} ${this.searchFailure} ${this.privateFailure}\r\n`);
                return;
              }
              if (this.omitSearchAnswer) {
                ok();
                return;
              }
              const criteria = args.slice('SEARCH '.length);
              // For date-only queries, deliberately supply a coarse superset.
              const results =
                /^(?:ALL|(?:(?:SINCE|BEFORE) "?[\w-]+"? ?)+)$/.test(criteria)
                  ? this.mailbox(user)[folder].map((m) => m.uid)
                  : this.searchResults?.(criteria, folder);
              if (this.malformedSearch) send('* SEARCH broken 9\r\n');
              else if (results)
                send(
                  `* SEARCH${results.length ? ` ${results.join(' ')}` : ''}\r\n`,
                );
              else {
                send(`${tag} BAD unscripted search\r\n`);
                return;
              }
              ok();
            } else if (verb === 'UID' && args.startsWith('FETCH')) {
              if (this.fetchPaddingLines) {
                const padding = `* OK ${'a'.repeat(62_000)}\r\n`;
                for (let i = 0; i < this.fetchPaddingLines; i++) send(padding);
              }
              const range = args.split(' ')[1];
              const ids = range.split(',').flatMap((entry) => {
                const [a, b] = entry.split(':').map(Number);
                return b
                  ? Array.from({ length: b - a + 1 }, (_, i) => a + i)
                  : [a];
              });
              const messages = this.mailbox(user)[folder].filter((m) =>
                ids.includes(m.uid),
              );
              for (const message of this.truncateFetch
                ? messages.slice(1)
                : messages) {
                const seq = this.mailbox(user)[folder].indexOf(message) + 1;
                let response = `* ${seq} FETCH (UID ${message.uid}`;
                if (args.includes('FLAGS'))
                  response += ` FLAGS (${message.seen ? '\\Seen' : ''})`;
                if (args.includes('INTERNALDATE') && !this.omitInternalDate) {
                  const date = new Date(message.date);
                  const months = [
                    'Jan',
                    'Feb',
                    'Mar',
                    'Apr',
                    'May',
                    'Jun',
                    'Jul',
                    'Aug',
                    'Sep',
                    'Oct',
                    'Nov',
                    'Dec',
                  ];
                  response +=
                    ` INTERNALDATE "${date.getUTCDate()}-${months[date.getUTCMonth()]}-${date.getUTCFullYear()} ` +
                    `${date.toISOString().slice(11, 19)} +0000"`;
                }
                if (args.includes('ENVELOPE'))
                  response += ` ENVELOPE ${envelope(message)}`;
                if (args.includes('BODYSTRUCTURE')) {
                  this.metadataUids.push(message.uid);
                  response += ` BODYSTRUCTURE ${message.structure}`;
                }
                const sections = [
                  ...args.matchAll(/BODY\.PEEK\[([\d.]+)\](?:<0\.(\d+)>)?/g),
                ];
                if (this.literalOverflow && sections.length) {
                  send(response + ` BODY[1]<0> {99999999}\r\n`);
                  return;
                }
                for (const [, part, max] of sections) {
                  const bytes = (
                    message.parts[part] ?? Buffer.alloc(0)
                  ).subarray(0, Number(max) || undefined);
                  response += ` BODY[${part}]<0> {${bytes.length}}\r\n`;
                  send(response);
                  send(bytes);
                  response = '';
                }
                send(response + ')\r\n');
              }
              ok();
            } else {
              send(`${tag} BAD unsupported fixture command\r\n`);
            }
          };
          this.sockets.add(socket);
          socket.on('close', () => this.sockets.delete(socket));
          queueMicrotask(() => {
            if (this.connectionError) {
              socket.destroy(
                Object.assign(new Error(this.privateFailure), {
                  code: this.connectionError,
                }),
              );
            } else {
              connected();
              send('* OK isolated IMAP fixture\r\n');
            }
          });
          return socket;
        },
      },
    });
  };

  close() {
    for (const socket of this.sockets) socket.destroy();
  }
}
