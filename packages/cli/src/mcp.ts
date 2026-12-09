import path from 'node:path';
import readline from 'node:readline';
import { CaptureStorage } from './storage.js';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: 'list_repros',
    description: 'List captured ReproTape bug bundles in the current repository (.reprotape/).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'read_bug_md',
    description: 'Read the privacy-redacted, token-budgeted BUG.md report for a specific capture ID (e.g. REPRO-001).',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Capture ID matching REPRO-NNN' } },
      required: ['id']
    }
  },
  {
    name: 'get_repro_assets',
    description: 'Return absolute file paths to screenshots, recordings, and raw telemetry.json for a capture ID.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Capture ID matching REPRO-NNN' } },
      required: ['id']
    }
  }
];

function writeRpc(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

export function startMcpServer(cwd = process.cwd(), captureDir?: string): void {
  const storage = new CaptureStorage(cwd, captureDir);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      return;
    }

    if (req.id === undefined) return;

    if (req.method === 'initialize') {
      writeRpc({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'reprotape', version: '1.0.0' }
        }
      });
      return;
    }

    if (req.method === 'tools/list') {
      writeRpc({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } });
      return;
    }

    if (req.method === 'tools/call') {
      const name = typeof req.params?.name === 'string' ? req.params.name : '';
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;

      try {
        if (name === 'list_repros') {
          const list = storage.listCaptures();
          writeRpc({
            jsonrpc: '2.0',
            id: req.id,
            result: { content: [{ type: 'text', text: JSON.stringify(list, null, 2) }] }
          });
          return;
        }

        if (name === 'read_bug_md') {
          const id = String(args.id ?? '');
          const bundle = storage.readCapture(id);
          if (!bundle) {
            writeRpc({
              jsonrpc: '2.0',
              id: req.id,
              result: { isError: true, content: [{ type: 'text', text: `Capture not found: ${id}` }] }
            });
            return;
          }
          writeRpc({
            jsonrpc: '2.0',
            id: req.id,
            result: { content: [{ type: 'text', text: bundle.bugMd }] }
          });
          return;
        }

        if (name === 'get_repro_assets') {
          const id = String(args.id ?? '');
          const bundle = storage.readCapture(id);
          if (!bundle) {
            writeRpc({
              jsonrpc: '2.0',
              id: req.id,
              result: { isError: true, content: [{ type: 'text', text: `Capture not found: ${id}` }] }
            });
            return;
          }
          const dir = storage.getCaptureDir(id);
          const toAbs = (rel?: string) => (rel ? path.resolve(dir, rel) : undefined);
          writeRpc({
            jsonrpc: '2.0',
            id: req.id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      captureDir: dir,
                      bugMdPath: path.join(dir, 'BUG.md'),
                      telemetryPath: path.join(dir, 'telemetry.json'),
                      assets: {
                        annotatedScreenshot: toAbs(bundle.metadata.assets.annotatedScreenshot),
                        recording: toAbs(bundle.metadata.assets.recording),
                        rawTelemetry: path.join(dir, 'telemetry.json'),
                        keyframes: bundle.metadata.assets.keyframes.map((k) => path.resolve(dir, k))
                      }
                    },
                    null,
                    2
                  )
                }
              ]
            }
          });
          return;
        }

        writeRpc({
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32601, message: `Unknown tool: ${name}` }
        });
      } catch (err: unknown) {
        writeRpc({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: err instanceof Error ? err.message : 'Tool error' }]
          }
        });
      }
      return;
    }

    writeRpc({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` }
    });
  });
}
