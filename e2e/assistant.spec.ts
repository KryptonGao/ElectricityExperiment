import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * The AI assistant talks to a mocked OpenAI-compatible server: the first reply calls tools that build a
 * series circuit, the second answers in Markdown.
 */

const SERIES = {
  components: [
    { type: 'battery', x: 0, y: 0 },
    { type: 'switch', x: 240, y: -120, params: { closed: true } },
    { type: 'lamp', x: 480, y: -120 },
    { type: 'ammeter', x: 240, y: 160 },
  ],
};
const WIRES = {
  wires: [
    { from: 'E1.pos', to: 'S1.a' },
    { from: 'S1.b', to: 'L1.a' },
    { from: 'L1.b', to: 'A1.0.6' },
    { from: 'A1.neg', to: 'E1.neg' },
  ],
};

function sse(chunks: unknown[]) {
  return chunks.map((chunk) => `data: ${typeof chunk === 'string' ? chunk : JSON.stringify(chunk)}\n\n`).join('');
}

async function mockModel(page: Page, requests: unknown[]) {
  await page.route('https://mock-llm.test/v1/chat/completions', async (route: Route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
    const body = route.request().postDataJSON() as { messages: { role: string }[] };
    requests.push(body);
    const answered = body.messages.filter((message) => message.role === 'tool').length;
    const chunks =
      answered === 0
        ? [
            { choices: [{ delta: { reasoning_content: '需要电池、开关、灯泡和电流表串联。' } }] },
            { choices: [{ delta: { content: '好的，我来搭建串联电路。' } }] },
            { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'add_components', arguments: JSON.stringify(SERIES) } }] } }] },
            { choices: [{ delta: { tool_calls: [{ index: 1, id: 'c2', type: 'function', function: { name: 'connect_terminals', arguments: JSON.stringify(WIRES) } }] } }] },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
            '[DONE]',
          ]
        : [
            { choices: [{ delta: { content: '电路已搭好：\n\n- **E1** 电池组\n- 电流表 `A1` 串联在回路中' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
            '[DONE]',
          ];
    await route.fulfill({ status: 200, headers: { ...cors(), 'content-type': 'text/event-stream' }, body: sse(chunks) });
  });
}

function cors() {
  return { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
}

async function emptyBench(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('status-bar')).toContainText('MNA 求解正常');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '新建' }).click();
  await expect(page.getByText('实验台是空的')).toBeVisible();
}

async function configureMockProfile(page: Page) {
  await page.getByTestId('toggle-assistant').click();
  await expect(page.getByTestId('ai-panel')).toHaveAttribute('data-open', 'true');
  await page.getByTestId('ai-configure').click();
  await page.getByTestId('ai-preset-custom').click();
  await page.getByTestId('ai-profile-name').fill('Mock');
  await page.getByTestId('ai-profile-model').fill('mock-model');
  await page.getByTestId('ai-profile-url').fill('https://mock-llm.test/v1');
  await expect(page.getByTestId('ai-settings-dialog')).toContainText('https://mock-llm.test/v1/chat/completions');
  await page.getByTestId('ai-profile-key').fill('sk-test');
  await page.getByRole('button', { name: '关闭' }).click();
  await expect(page.getByTestId('ai-model-menu')).toContainText('Mock · mock-model');
}

test('the assistant builds a circuit through tool calls and answers', async ({ page }) => {
  const requests: any[] = [];
  await mockModel(page, requests);
  await emptyBench(page);
  await configureMockProfile(page);

  await page.getByTestId('ai-input').fill('搭一个串联电路');
  await page.getByTestId('ai-input').press('Enter');

  await expect(page.getByTestId('ai-user-message')).toHaveText('搭一个串联电路');
  const reply = page.getByTestId('ai-assistant-message');
  await expect(reply).toHaveAttribute('data-status', 'done');
  await expect(reply.getByTestId('ai-thinking')).toContainText('已思考');
  await expect(reply.getByTestId('ai-tool')).toHaveText(['添加了 E1、S1、L1、A1', '连接了 4 根导线']);
  await expect(reply.locator('strong')).toHaveText('E1');

  // The circuit is on the bench and conducts.
  for (const label of ['E1', 'S1', 'L1', 'A1']) await expect(page.getByTestId(`component-${label}`)).toBeVisible();
  await expect(page.getByTestId('status-bar')).toContainText('MNA 求解正常');

  // Request shape: tools declared, system prompt with the bench, results fed back.
  expect(requests).toHaveLength(2);
  expect(requests[0].tools.map((tool: { function: { name: string } }) => tool.function.name)).toContain('connect_terminals');
  expect(requests[0].messages[0].role).toBe('system');
  expect(requests[1].messages.filter((m: { role: string }) => m.role === 'tool')).toHaveLength(2);

  // Each tool call is one undo step; "还原电路" restores the empty bench.
  await page.getByTestId('ai-restore').click();
  await expect(page.getByText('实验台是空的')).toBeVisible();
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('component-A1')).toBeVisible();
});

test('model errors are shown with a retry', async ({ page }) => {
  await page.route('https://mock-llm.test/v1/chat/completions', (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: cors() })
      : route.fulfill({ status: 401, headers: { ...cors(), 'content-type': 'application/json' }, body: JSON.stringify({ error: { message: 'bad key' } }) }),
  );
  await emptyBench(page);
  await configureMockProfile(page);
  await page.getByTestId('ai-input').fill('你好');
  await page.getByTestId('ai-send').click();
  await expect(page.getByTestId('ai-error')).toContainText('API Key 无效或缺失（401）：bad key');
  await expect(page.getByTestId('ai-error').getByRole('button', { name: '检查模型设置' })).toBeVisible();
});

test('a reply cut off while thinking explains why and offers to continue', async ({ page }) => {
  let calls = 0;
  await page.route('https://mock-llm.test/v1/chat/completions', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
    calls++;
    const chunks =
      calls === 1
        ? [{ choices: [{ delta: { reasoning_content: '这个电路很复杂，需要仔细规划……' } }] }, { choices: [{ delta: {}, finish_reason: 'length' }] }, '[DONE]']
        : [{ choices: [{ delta: { content: '继续完成。' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, '[DONE]'];
    return route.fulfill({ status: 200, headers: { ...cors(), 'content-type': 'text/event-stream' }, body: sse(chunks) });
  });
  await emptyBench(page);
  await configureMockProfile(page);
  await page.getByTestId('ai-input').fill('让电路变得超级复杂');
  await page.getByTestId('ai-send').click();
  await expect(page.getByTestId('ai-error')).toContainText('模型思考内容太长');
  await expect(page.getByTestId('ai-thinking')).toContainText('已思考');
  await page.getByTestId('ai-continue').click();
  await expect(page.getByTestId('ai-user-message').last()).toHaveText('继续');
  await expect(page.getByTestId('ai-assistant-message').last()).toContainText('继续完成。');
});
