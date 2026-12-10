import test from 'node:test';import assert from 'node:assert/strict';import {normalizePiped,choosePiped,attachAudioSync} from '../src/lib/pipedPlayback.mjs';
test('selects highest compatible track and its audio or muxed 360p',()=>{const url='https://media.example.test/v';const m=normalizePiped({videoStreams:[{url,height:1080,videoOnly:true,mimeType:'video/mp4'},{url,height:360,videoOnly:false,mimeType:'video/mp4'},{url:'http://bad.test/x',height:2160}],audioStreams:[{url,mimeType:'audio/mp4'}]});assert.equal(choosePiped(m).height,1080);assert.equal(choosePiped(m).audioUrl,url);assert.equal(choosePiped(m,360).audioUrl,null);assert.equal(choosePiped(m,720).height,360);});


test('falls back to combined audio and video when separate audio is unavailable', () => {
  const manifest = normalizePiped({
    videoStreams: [
      { url: 'https://media.example.test/silent', height: 1080, videoOnly: true },
      { url: 'https://media.example.test/combined', height: 360, videoOnly: false },
    ],
    audioStreams: [{ url: 'http://media.example.test/invalid' }],
  });
  assert.equal(choosePiped(manifest, 1080).url, 'https://media.example.test/combined');
  assert.equal(choosePiped(manifest).audioUrl, null);
});

test('retries audio interrupted during native playback and reports genuine failures', async () => {
  class Media extends EventTarget {
    paused = false;
    currentTime = 8;
    readyState = 1;
    seekable = { length: 1, start: () => 0, end: () => 10 };
    pause() { this.paused = true; }
  }

  const video = new Media();
  const audio = new Media();
  audio.currentTime = 0;
  audio.paused = true;

  let attempts = 0;
  audio.play = async () => {
    attempts++;
    if (attempts === 1) throw new DOMException('Audio playback was interrupted', 'AbortError');
    if (attempts === 3) throw new DOMException('Unsupported audio', 'NotSupportedError');
    audio.paused = false;
  };

  let failures = 0;
  const nextTask = () => new Promise(resolve => setImmediate(resolve));
  const detach = attachAudioSync(video, audio, () => failures++);
  try {
    await nextTask();
    assert.equal(failures, 0);
    assert.equal(video.paused, false);

    video.dispatchEvent(new Event('timeupdate'));
    await nextTask();
    assert.equal(audio.paused, false);
    assert.equal(audio.currentTime, 8);

    audio.pause();
    video.dispatchEvent(new Event('timeupdate'));
    await nextTask();
    assert.equal(failures, 1);
    assert.equal(video.paused, true);
  } finally {
    detach();
  }
});
