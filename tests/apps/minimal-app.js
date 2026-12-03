// The smallest valid Loupe app: a model to copy when starting a new app.
// The screen shows a title; each phone sees a frame glued to the screen.
// Importing this module does nothing; the library calls into it.

export default {
  id: 'minimal',
  screen: {
    background: '#234', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#234';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      g.fillStyle = '#fff';
      g.font = '96px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText('Hello, Loupe', api.scene.width / 2, api.scene.height / 2);
    },
  },
  lens: {
    setup() {},
    draw(g, api) {
      g.strokeStyle = '#ff0';
      g.lineWidth = 12;
      g.strokeRect(220, 220, api.scene.width - 440, api.scene.height - 440);
    },
  },
};
