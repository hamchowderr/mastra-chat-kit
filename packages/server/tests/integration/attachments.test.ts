import { afterEach, describe, expect, it, vi } from 'vitest';
import { type MessageBody, sendThroughBuiltIn } from '../helpers/built-in-session';

/**
 * An image attached in the composer reaches the model. The test posts the body the web
 * hook sends (`files: [{ data, mediaType, filename }]`, `data` raw base64) to Mastra's
 * built-in send-message route, backed by a real AgentController session on AIMock.
 * The raw provider request is captured on its way to AIMock (AIMock's own journal
 * normalizes messages to text, so it can't show an image block).
 */

// 1×1 red PNG.
const RED_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const PNG_BYTES = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Capture every request body sent to the model provider (AIMock's /v1/messages). */
function captureProviderRequests() {
  const sent: string[] = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/v1/messages') && typeof init?.body === 'string') sent.push(init.body);
    return realFetch(input, init);
  });
  return sent;
}

/** One turn through the built-in send-message route; returns the ack and the events. */
const postStream = (resourceId: string, body: MessageBody) => sendThroughBuiltIn(resourceId, body);

describe('image attachments (AIMock)', () => {
  it('sends an attached image to the model with the message, through the built-in message route', async () => {
    const sent = captureProviderRequests();
    const { ack, text } = await postStream('u-attach', {
      message: 'What is in this picture?',
      files: [{ data: RED_PNG.split(',')[1] ?? '', mediaType: 'image/png', filename: 'red.png' }],
    });

    expect(ack).toEqual({ ok: true });
    expect(text).toContain('A small red square.');
    const body = sent.join('\n');
    // The provider request carried the image itself as an image block, not just its name.
    expect(body).toContain('What is in this picture?');
    expect(body).toMatch(/"type":"image"/);
    expect(body).toContain(PNG_BYTES);
  });

  it('sends an image with no text', async () => {
    const sent = captureProviderRequests();
    const { ack } = await postStream('u-attach-only', {
      message: '',
      files: [{ data: RED_PNG.split(',')[1] ?? '', mediaType: 'image/png', filename: 'red.png' }],
    });

    expect(ack).toEqual({ ok: true });
    const body = sent.join('\n');
    expect(body).toMatch(/"type":"image"/);
    expect(body).toContain(PNG_BYTES);
  });
});
