const s = Scene.mount(document.getElementById('root'), {
  onReady: () => api.report({ type: 'ready' }),
  onError: message => api.report({ type: 'error', message }),
});
api.getConfig().then(s.update);
api.onConfig(s.update);
api.onPause(p => s.pause(p.paused, p.release));
