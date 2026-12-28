// Lets a 3D mouse move the model. The software of 3Dconnexion runs a small server on the computer for this. It asks where
// the camera is, works out the movement with the user's own settings for the device, and sends the new camera.
//
// The server speaks WAMP 1 over a WebSocket: every message is a list that starts with one of the numbers of KIND. Without
// the server, nothing happens.
const ScSpaceMouse = (() => {
  const HOST = '127.51.68.120';
  const KIND = { welcome: 0, prefix: 1, call: 2, result: 3, error: 4, subscribe: 5, event: 8 };
  // How long to wait before a lost connection is made again. The time doubles after each try, up to the longest.
  const AGAIN = 2000;
  const LONGEST = 60000;
  // A server that does not finish the start of the session in this time is given up.
  const LIMIT = 5000;

  /**
   * Connects to the server. `read(name)` gives a property of the view, such as `view.affine`, or undefined when there is
   * none. `write(name, value)` gets the properties that the server changes.
   */
  function make({ read, write }) {
    let wanted = false; // Whether the 3D mouse has to move this view.
    let connection = null;
    let worked = false; // There was a connection before, so it is worth trying again.
    let pause = AGAIN;
    let timer = null;

    async function connect() {
      clearTimeout(timer);
      const mine = { socket: null, topic: null, ready: false, askedAgain: false };
      connection = mine;
      const lost = () => {
        if (connection !== mine) {
          return;
        }
        connection = null;
        clearTimeout(limit);
        if (mine.ready) {
          write('motion', false);
        }
        // On a computer without the server there is no second try until the tab is active again.
        if (wanted && (worked || mine.askedAgain)) {
          timer = setTimeout(connect, pause);
          pause = Math.min(pause * 2, LONGEST);
        }
      };
      const limit = setTimeout(() => {
        lost();
        if (mine.socket) {
          mine.socket.close();
        }
      }, LIMIT);
      let port;
      try {
        ({ port } = await (await fetch(`https://${HOST}:8181/3dconnexion/nlproxy`)).json());
        if (connection !== mine) {
          return;
        }
        mine.socket = new WebSocket(`wss://${HOST}:${Number(port)}`, 'wamp');
      } catch (_) {
        lost();
        return;
      }
      const waiting = new Map();
      let calls = 0;
      const send = (...message) => mine.socket.send(JSON.stringify(message));
      const call = (name, ...values) => new Promise((resolve, reject) => {
        const id = `call${++calls}`;
        waiting.set(id, { resolve, reject });
        send(KIND.call, id, `3dx_rpc:${name}`, ...values);
      });
      mine.update = (values) => call('update', mine.topic, values).catch(() => {});

      const start = async () => {
        send(KIND.prefix, '3dx_rpc', `wss://${HOST}/3dconnexion#`);
        send(KIND.prefix, '3dconnexion', `wss://${HOST}/3dconnexion/`);
        const { connexion } = await call('create', '3dconnexion:3dmouse', '0.8.1');
        const { instance } = await call('create', '3dconnexion:3dcontroller', connexion, { version: 0, name: 'Preview for SolidCraft' });
        mine.topic = `3dconnexion:3dcontroller/${instance}`;
        send(KIND.subscribe, mine.topic);
        mine.ready = true;
        worked = true;
        pause = AGAIN;
        clearTimeout(limit);
        mine.update({ focus: wanted });
      };

      const asked = ([, id, what, , name, value]) => {
        if (what === 'self:read') {
          const answer = read(name);
          if (answer === undefined) {
            send(KIND.error, id, `wss://${HOST}/3dconnexion#5`, 'not available');
          } else {
            send(KIND.result, id, answer);
          }
        } else if (what === 'self:update') {
          write(name, value);
          send(KIND.result, id, null);
        }
      };

      mine.socket.onclose = lost;
      mine.socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        const [kind, id, value] = message;
        if (kind === KIND.welcome) {
          start().catch(() => mine.socket.close());
        } else if (kind === KIND.result || kind === KIND.error) {
          const one = waiting.get(id);
          waiting.delete(id);
          if (one) {
            (kind === KIND.result ? one.resolve : one.reject)(value);
          }
        } else if (kind === KIND.event && value[0] === KIND.call) {
          asked(value);
        }
      };
    }

    return {
      /** Lets the 3D mouse move this view, or leaves it to another tab or program. */
      use(on) {
        if (on === wanted) {
          return;
        }
        wanted = on;
        clearTimeout(timer);
        if (!connection) {
          if (on) {
            connect();
          }
        } else if (connection.ready) {
          connection.update({ focus: on });
        } else {
          connection.askedAgain = on;
        }
      },
    };
  }

  return { make };
})();
if (typeof module !== 'undefined') {
  module.exports = ScSpaceMouse;
}
