import { afterEach, describe, expect, it, vi } from 'vitest';
import { wirePolyline } from '../circuit/geometry';
import { simulate } from '../circuit/simulate';
import { emptyDoc, type CircuitDoc } from '../circuit/types';
import { runAgent } from './agent';
import { executeCircuitTool, routeWire, type CircuitWorkspace } from './circuitTools';
import { PRESETS, profileFromPreset } from './settings';
import { buildSystemPrompt } from './systemPrompt';
import type { AssistantMessage, ModelProfile } from './types';

function workspace(initial: CircuitDoc = emptyDoc()) {
  const history: CircuitDoc[] = [];
  const ws: CircuitWorkspace & { doc: CircuitDoc; history: CircuitDoc[] } = {
    doc: initial,
    history,
    getDoc: () => ws.doc,
    commit(doc) {
      history.push(ws.doc);
      ws.doc = doc;
    },
  };
  return ws;
}

function call(ws: CircuitWorkspace, name: string, args: unknown = {}) {
  return executeCircuitTool(name, JSON.stringify(args), ws);
}

const SERIES = {
  components: [
    { type: 'battery', x: 0, y: 0 },
    { type: 'switch', x: 240, y: -120, params: { closed: true } },
    { type: 'lamp', x: 480, y: -120 },
    { type: 'ammeter', x: 240, y: 160 },
  ],
};
const SERIES_WIRES = {
  wires: [
    { from: 'E1.+', to: 'S1.a' },
    { from: 'S1.b', to: 'L1.a' },
    { from: 'L1.b', to: 'A1.0.6' },
    { from: 'A1.neg', to: 'E1.neg' },
  ],
};

describe('circuit tools', () => {
  it('builds a working series circuit, one undo step per call', () => {
    const ws = workspace();
    const added = call(ws, 'add_components', SERIES);
    expect(added.ok).toBe(true);
    expect(added.summary).toBe('添加了 E1、S1、L1、A1');
    expect(added.added).toBe(4);
    const wired = call(ws, 'connect_terminals', SERIES_WIRES);
    expect(wired.ok).toBe(true);
    expect(wired.result).toMatchObject({ connected: ['E1.pos → S1.a', 'S1.b → L1.a', 'L1.b → A1.0.6', 'A1.neg → E1.neg'] });
    expect(ws.history).toHaveLength(2);
    expect(ws.doc.wires).toHaveLength(4);
    // routed wires only use horizontal and vertical segments
    for (const wire of ws.doc.wires) {
      const path = wirePolyline(ws.doc, wire)!;
      for (let i = 1; i < path.length; i++) expect(path[i].x === path[i - 1].x || path[i].y === path[i - 1].y).toBe(true);
    }

    const result = simulate(ws.doc);
    expect(result.status).toBe('ok');
    const ammeter = ws.doc.components.find((c) => c.label === 'A1')!;
    expect(result.components[ammeter.id].readings[0].value).toBeGreaterThan(0.3);

    const report = call(ws, 'simulate_circuit');
    expect(report.result).toMatchObject({ status: '正常' });
    const lamp = (report.result as { components: { component: string; current?: string }[] }).components.find((c) => c.component === 'L1');
    expect(lamp?.current).toMatch(/A$/);
  });

  it('describes the circuit with labels and terminal connections', () => {
    const ws = workspace();
    call(ws, 'add_components', SERIES);
    call(ws, 'connect_terminals', SERIES_WIRES);
    const circuit = call(ws, 'get_circuit').result as { components: { label: string; terminals: Record<string, { wires: string[] }> }[]; wires: unknown[] };
    const battery = circuit.components.find((c) => c.label === 'E1')!;
    expect(battery.terminals.pos.wires).toEqual(['S1.a']);
    expect(battery.terminals.neg.wires).toEqual(['A1.neg']);
    expect(circuit.wires).toHaveLength(4);
  });

  it('reports bad references, unknown params and duplicates without failing the rest', () => {
    const ws = workspace();
    const added = call(ws, 'add_components', {
      components: [
        { type: 'resistor', x: 0, y: 0, params: { resistance: 99999, colour: 'red' } },
        { type: 'nope', x: 0, y: 0 },
        { type: 'resistor', x: 20, y: 0, label: 'R1' },
      ],
    });
    expect(added.ok).toBe(false);
    const result = added.result as { created: { label: string; params: { resistance: number } }[]; warnings: string[]; errors: string[] };
    expect(result.created.map((c) => c.label)).toEqual(['R1', 'R2']);
    expect(result.created[0].params.resistance).toBeLessThan(99999);
    expect(result.errors[0]).toContain('未知器材');
    expect(result.warnings.join('\n')).toContain('没有参数 colour');
    expect(result.warnings.join('\n')).toContain('标签 R1 已被使用');
    expect(result.warnings.join('\n')).toContain('重叠');

    const wired = call(ws, 'connect_terminals', { wires: [{ from: 'R1.a', to: 'R2.b' }, { from: 'R1.a', to: 'R2.b' }, { from: 'R9.a', to: 'R1.b' }, { from: 'R1.x', to: 'R2.a' }] });
    const outcome = wired.result as { connected: string[]; skipped: string[]; errors: string[] };
    expect(outcome.connected).toHaveLength(1);
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.errors[0]).toBe('找不到元件 R9');
    expect(outcome.errors[1]).toContain('没有接线柱“x”');
  });

  it('updates params, moves with rerouting, and deletes', () => {
    const ws = workspace();
    call(ws, 'add_components', SERIES);
    call(ws, 'connect_terminals', SERIES_WIRES);
    const updated = call(ws, 'update_components', { updates: [{ component: 'S1', params: { closed: false } }, { component: 'L1', x: 520, y: -100, rotation: 90 }] });
    expect(updated.ok).toBe(true);
    const lamp = ws.doc.components.find((c) => c.label === 'L1')!;
    expect([lamp.x, lamp.y, lamp.rotation]).toEqual([520, -100, 90]);
    expect(ws.doc.components.find((c) => c.label === 'S1')!.params.closed).toBe(false);

    const deleted = call(ws, 'delete_items', { connections: [{ from: 'S1.b', to: 'L1.a' }], components: ['A1'] });
    expect(deleted.ok).toBe(true);
    expect(ws.doc.components.map((c) => c.label)).toEqual(['E1', 'S1', 'L1']);
    expect(ws.doc.wires).toHaveLength(1);

    expect(call(ws, 'clear_circuit').changed).toBe(true);
    expect(ws.doc.components).toHaveLength(0);
  });

  it('loads an example and rejects malformed arguments', () => {
    const ws = workspace();
    const loaded = call(ws, 'load_example', { id: 'parallel' });
    expect(loaded.ok).toBe(true);
    expect(ws.doc.templateId).toBe('parallel');
    const bad = executeCircuitTool('add_components', '{"components": [', ws);
    expect(bad.ok).toBe(false);
    expect(bad.summary).toBe('参数格式错误');
    expect(call(ws, 'teleport').ok).toBe(false);
  });

  it('routes wires out of the component body with orthogonal segments', () => {
    const ws = workspace();
    call(ws, 'add_components', { components: [{ type: 'resistor', x: 0, y: 0 }, { type: 'resistor', x: 200, y: 200 }] });
    const [r1, r2] = ws.doc.components;
    const points = routeWire(ws.doc, { componentId: r1.id, terminalId: 'b' }, { componentId: r2.id, terminalId: 'a' });
    const path = [{ x: 60, y: 0 }, ...points, { x: 140, y: 200 }];
    for (let i = 1; i < path.length; i++) expect(path[i].x === path[i - 1].x || path[i].y === path[i - 1].y).toBe(true);
    expect(points[0]).toEqual({ x: 80, y: 0 });
  });

  it('puts the component catalog and the bench into the system prompt', () => {
    const prompt = buildSystemPrompt(emptyDoc(), '测试');
    expect(prompt).toContain('battery「');
    expect(prompt).toContain('ammeter「');
    expect(prompt).toContain('实验台是空的');
  });
});

/* ---------- Agent loop against a mocked OpenAI-compatible server ---------- */

function sseResponse(chunks: unknown[]): Response {
  const body = chunks.map((chunk) => `data: ${typeof chunk === 'string' ? chunk : JSON.stringify(chunk)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function toolCallChunks(calls: { id: string; name: string; args: unknown }[]) {
  return [
    ...calls.map((c, index) => ({ choices: [{ delta: { tool_calls: [{ index, id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }] } }] })),
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    '[DONE]',
  ];
}

function newMessage(): AssistantMessage {
  return { id: 'a', role: 'assistant', steps: [], status: 'streaming', createdAt: 0, modelLabel: 'test' };
}

describe('agent loop', () => {
  afterEach(() => vi.unstubAllGlobals());

  const profile: ModelProfile = { ...profileFromPreset(PRESETS.find((p) => p.id === 'deepseek')!), apiKey: 'sk' };

  it('executes tool calls, feeds results back and stops on a text answer', async () => {
    const bodies: any[] = [];
    const replies = [
      sseResponse(toolCallChunks([{ id: 'c1', name: 'add_components', args: SERIES }])),
      sseResponse(toolCallChunks([{ id: 'c2', name: 'connect_terminals', args: SERIES_WIRES }, { id: 'c3', name: 'simulate_circuit', args: {} }])),
      sseResponse([{ choices: [{ delta: { content: '电路已搭好，电流约 0.36 A。' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, '[DONE]']),
    ];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return replies.shift()!;
    });
    const ws = workspace();
    const message = newMessage();
    let updates = 0;
    await runAgent({
      profile,
      thinking: false,
      history: [{ id: 'u', role: 'user', text: '搭串联电路', createdAt: 0 }],
      message,
      workspace: ws,
      system: () => 'SYS',
      signal: new AbortController().signal,
      onUpdate: () => updates++,
    });
    expect(updates).toBeGreaterThan(3);
    expect(message.changedCircuit).toBe(true);
    expect(message.steps).toHaveLength(3);
    expect(message.steps[1].blocks.map((b) => (b.type === 'tool' ? b.status : b.type))).toEqual(['done', 'done']);
    expect(ws.doc.components).toHaveLength(4);
    expect(ws.doc.wires).toHaveLength(4);
    // the third request carries both tool results
    const tools = bodies[2].messages.filter((m: { role: string }) => m.role === 'tool');
    expect(tools.map((m: { tool_call_id: string }) => m.tool_call_id)).toEqual(['c1', 'c2', 'c3']);
    expect(JSON.parse(tools[2].content).status).toBe('正常');
    expect(bodies[0].thinking).toEqual({ type: 'disabled' });
  });

  it('turns HTTP failures into readable errors', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message: 'Authentication Fails' } }), { status: 401 }));
    const message = newMessage();
    await expect(
      runAgent({ profile, thinking: false, history: [], message, workspace: workspace(), system: () => '', signal: new AbortController().signal, onUpdate: () => {} }),
    ).rejects.toMatchObject({ info: { kind: 'http', status: 401, message: 'API Key 无效或缺失（401）：Authentication Fails' } });
  });

  it('reports a stream that ends early', async () => {
    vi.stubGlobal('fetch', async () => sseResponse([{ choices: [{ delta: { content: 'half' } }] }]));
    await expect(
      runAgent({ profile, thinking: false, history: [], message: newMessage(), workspace: workspace(), system: () => '', signal: new AbortController().signal, onUpdate: () => {} }),
    ).rejects.toMatchObject({ info: { kind: 'stream' } });
  });

  it('stops when aborted mid-stream', async () => {
    const controller = new AbortController();
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'part' } }] })}\n\n`));
          init.signal?.addEventListener('abort', () => c.error(new DOMException('Aborted', 'AbortError')));
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    const message = newMessage();
    const running = runAgent({
      profile,
      thinking: false,
      history: [],
      message,
      workspace: workspace(),
      system: () => '',
      signal: controller.signal,
      onUpdate: () => {
        if (message.steps[0]?.blocks.length) controller.abort();
      },
    });
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    expect(message.steps[0].blocks).toEqual([{ type: 'text', text: 'part' }]);
  });
});

describe('agent loop endings', () => {
  afterEach(() => vi.unstubAllGlobals());

  const base: ModelProfile = { ...profileFromPreset(PRESETS.find((p) => p.id === 'deepseek')!), apiKey: 'sk' };
  const thinkingOnly = (finish: string) => sseResponse([{ choices: [{ delta: { reasoning_content: '想了很久……' } }] }, { choices: [{ delta: {}, finish_reason: finish }] }, '[DONE]']);
  const go = (profile: ModelProfile, message = newMessage()) =>
    runAgent({ profile, thinking: true, history: [{ id: 'u', role: 'user', text: '很复杂的电路', createdAt: 0 }], message, workspace: workspace(), system: () => '', signal: new AbortController().signal, onUpdate: () => {} });

  it('reports a reply cut off by the token limit instead of finishing silently', async () => {
    vi.stubGlobal('fetch', async () => thinkingOnly('length'));
    await expect(go(base)).rejects.toMatchObject({
      info: { kind: 'truncated', message: expect.stringContaining('模型思考内容太长') },
    });
  });

  it('asks again once after an empty reply, then reports it', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls++;
      return thinkingOnly('stop');
    });
    await expect(go(base)).rejects.toMatchObject({ info: { kind: 'empty', message: expect.stringContaining('结束原因：stop') } });
    expect(calls).toBe(2);
  });

  it('recovers when the retry answers', async () => {
    const replies = [thinkingOnly('stop'), sseResponse([{ choices: [{ delta: { content: '好了' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, '[DONE]'])];
    vi.stubGlobal('fetch', async () => replies.shift()!);
    const message = newMessage();
    await go(base, message);
    expect(message.steps.at(-1)!.blocks).toEqual([{ type: 'text', text: '好了' }]);
  });

  it('never sends an output limit on OpenAI-style protocols', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return sseResponse([{ choices: [{ delta: { content: 'ok' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, '[DONE]']);
    });
    await go(base);
    expect(bodies[0].max_tokens).toBeUndefined();
    expect(bodies[0].max_completion_tokens).toBeUndefined();
  });

  it('lowers Anthropic max_tokens to the limit a model reports and retries', async () => {
    const claude: ModelProfile = { ...profileFromPreset(PRESETS.find((p) => p.id === 'anthropic')!), apiKey: 'sk', model: 'claude-old-model' };
    const sent: number[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push(body.max_tokens);
      if (body.max_tokens > 32000) {
        return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: `max_tokens: ${body.max_tokens} > 32000, which is the maximum allowed number of output tokens for claude-old-model` } }), { status: 400 });
      }
      const events = [
        { type: 'message_start', message: {} },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '好' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
        { type: 'message_stop' },
      ];
      return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    await go(claude);
    await go(claude);
    // first request learns the limit; later requests use it directly
    expect(sent).toEqual([64000, 32000, 32000]);
  });
});
