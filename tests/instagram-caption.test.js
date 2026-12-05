import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSourceCaption, chooseUploadCaption } from '../src/instagram-caption.js';

test('extracts the complete original caption including hashtags and line breaks', () => {
  const caption = 'A day in the city ✨\n\n#travel #indonesia @creator';
  assert.equal(extractSourceCaption({ caption: { text: caption } }), caption);
});

test('supports Instagram caption_text and yt-dlp description metadata', () => {
  assert.equal(extractSourceCaption({ caption_text: 'Original #tag' }), 'Original #tag');
  assert.equal(extractSourceCaption({ description: 'Description #tag' }), 'Description #tag');
});

test('extracts hashtags when metadata provides tags separately', () => {
  assert.equal(extractSourceCaption({ hashtags: ['travel', '#indonesia'] }), '#travel #indonesia');
});

test('source caption takes priority over default caption', () => {
  assert.equal(chooseUploadCaption({ sourceCaption: 'Source #hashtag', defaultCaption: 'Default' }), 'Source #hashtag');
});

test('explicit caption overrides source caption and default', () => {
  assert.equal(chooseUploadCaption({ sourceCaption: 'Source', overrideCaption: 'Custom', defaultCaption: 'Default' }), 'Custom');
});

test('can disable source-caption forwarding and use configured default', () => {
  assert.equal(chooseUploadCaption({ sourceCaption: 'Source', defaultCaption: 'Default', preserveSourceCaption: false }), 'Default');
});
