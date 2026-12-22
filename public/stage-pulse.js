// Ends a script that never does. Where a browser keeps the stage and the main page in one process, as Safari does, an endless loop stops
// both, and nothing outside of the loop can help: no timer, no message, and in WebKit not even the requests of a worker. So the help is in
// the loop. Every loop and every function of a piece counts its rounds, and a script that has gone on for LIMIT_MS without a pause gets an
// error thrown. That also says for certain whose script it was, on every engine.
//
// Not covered: what never comes back from one call, such as a regular expression that tries everything, and code a script makes from text.
// For those there are the watchdog in shell.js and public/ledger.js.
export const LIMIT_MS = 3000;
// A plain variable counts down, which costs a tenth of a look at the clock. How far is up to how fast it goes: two looks are to be some
// milliseconds apart, whether a round takes a nanosecond or a tenth of a second.
// The whole script shares LEFT, and every call takes one from it. A function with loops counts their rounds in HERE, a variable of its own, which
// need not be written to memory each time. It takes the first FREE rounds from LEFT all at once, so many short calls come to a look as well.
// In an innermost loop, where most of the time goes, even that can triple the time: the numbers it works with have to survive a call that is
// hardly ever made, and V8 checks each step down for an overflow. So there the look is put around the loop, and GONE counts up to a bound that stays:
//   for (let i = 0; i < n; i++) work(i);
//   for (let i = 0;;) { let GONE = 0; for (; GONE++ < HERE && (i < n); i++) work(i); if (GONE <= HERE) { HERE -= GONE; break; } HERE = LOOK(); }
// When the count runs out the inner loop is left before its test, and goes on with that test. Not for a loop that makes functions, which would
// then share one `i`, nor for one with a label, which `continue` needs at the inner loop and `break` at the outer one.
const LEFT = "__left", HERE = "__here", GONE = "__gone", LOOK = "__look", FREE = 32;
const MOST_ROUNDS = 1024, SOON_MS = 1, LATE_MS = 8;
// The time between two looks counts as no more than this. A computer that slept or a script held at a breakpoint makes one long gap, not many.
const MOST_GAP_MS = 1000;

const LOOPS = new Set(["ForStatement", "ForInStatement", "ForOfStatement", "WhileStatement", "DoWhileStatement"]);
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

// What tells the names of the counting from every name in this script.
function tailFor(code) {
  let tail = "";
  while ([LEFT, HERE, GONE, LOOK].some((name) => code.includes(name + tail))) tail += "_";
  return tail;
}

// The same script with the counting in it, on the same lines. `parse` is that of meriyah. What it cannot read comes back as it was: the
// browser then says what is wrong with it.
export function withPulse(code, parse, tail = tailFor(code)) {
  const left = LEFT + tail, here = HERE + tail, gone = GONE + tail, look = `${LOOK}${tail}()`;
  const call = `--${left}<0&&(${left}=${look})`, round = `--${here}<0&&(${here}=${look})`, first = `let ${here}=${FREE};(${left}-=${FREE})<0&&(${left}=${look})`;
  const head = "async function f(){{", source = `${head}${code}\n}}`; // As in runIn(): in a block, where "use strict" is a mere string.
  let tree;
  try { tree = parse(source, { next: true, webcompat: true, ranges: true }); } catch (e) { console.info(`not counted: ${e.message}`); return code; }
  const puts = []; // [place, text, order]
  const wrap = ({ start, end }, before, after) => puts.push([start, before, 1], [end, after, -start]); // Whatever ends at one place ends from the inside out.
  const whole = {}, owners = [], loops = []; // The script itself has its HERE as a parameter.
  const todo = [{ node: tree.body[0].body, owner: whole }]; // `owner`: the function it is in, `loop`: the loop. A list, because a long sum is a deep tree.
  while (todo.length) {
    const { node, owner, loop, label } = todo.pop(), { type, body } = node;
    let inside = owner, around = loop;
    if (LOOPS.has(type)) {
      if (loop) loop.simple = false;
      if (owner) owner.loops = true;
      loops.push(around = { node, owner, simple: Boolean(owner && !label && node.test && (type === "WhileStatement" || type === "ForStatement")) });
    } else if (FUNCTIONS.has(type)) {
      if (loop) loop.simple = false;
      inside = around = null;
      if (body.type !== "BlockStatement") wrap(body, `(${call},`, ")");
      else owners.push(inside = { place: body.body.findLast((s) => s.directive !== undefined)?.end ?? body.start + 1 }); // "use strict" has to stay first.
    } else if (type === "StaticBlock") inside = null; // Has no variables of the function around it to itself.
    else if (loop && (type === "ClassBody" || node.name === "eval")) loop.simple = false; // A field is a function too, and eval() may make one.
    for (const value of Object.values(node)) for (const one of Array.isArray(value) ? value : [value]) if (typeof one?.type === "string") todo.push({ node: one, owner: inside, loop: around, label: type === "LabeledStatement" });
  }
  for (const { node, owner, simple } of loops) {
    const { init, test, body } = node, text = `${owner ? round : call};`;
    if (simple && (!init || /^\s*;/.test(source.slice(init.end, init.end + 99)))) {
      if (init) puts.push([init.end, `;;){let ${gone}=0;for(`, 1]); else puts.push([node.start, `for(;;){let ${gone}=0;`, 1]);
      wrap(test, `${gone}++<${here}&&(`, ")");
      puts.push([body.end, `;if(${gone}<=${here}){${here}-=${gone};break}${here}=${look}}`, -node.start - 0.5]); // Before the end of a loop that has this one as its body.
    } else if (body.type === "BlockStatement") puts.push([body.start + 1, text, 1]); else wrap(body, `{${text}`, "}");
  }
  for (const { place, loops } of owners) puts.push([place, `;${loops ? first : call};`, 1]);
  let out = "", at = head.length;
  for (const [place, text] of puts.sort((a, b) => a[0] - b[0] || a[2] - b[2])) { out += source.slice(at, place) + text; at = place; }
  return out + source.slice(at, -3);
}

// For runIn() in piece-scope.js: the names of a script with those of the counting, and its text with the counting in it.
export const counting = (parse, look) => (names, code) => {
  const tail = tailFor(code);
  return { names: { ...names, [LEFT + tail]: 0, [HERE + tail]: 0, [LOOK + tail]: look }, code: withPulse(code, parse, tail) };
};

// From here on nothing is used that a piece could have changed for all, such as Math.min or the methods of a list. Otherwise it could make
// the others look stuck, on purpose or not.

// Calls back once the browser has done something else. Not a timer: those of a hidden tab may wait for a minute.
export function createLater({ MessageChannel }) {
  const { port1, port2 } = new MessageChannel(), post = port2.postMessage.bind(port2);
  let first = null, last = null; // { fn, next }
  port1.onmessage = () => {
    const { fn } = first;
    first = first.next;
    fn();
  };
  return (fn) => {
    const it = { fn, next: null };
    if (first) last.next = it; else first = it;
    last = it;
    post(0);
  };
}

// What one script looks with: says how many rounds it may go before the next look, or throws. `later(fn)` calls back once the browser has
// done something else, `onStuck()` is called once. `limit` has no default: one that is left out could be found on Object.prototype.
// Whoever has a look can use up the time of its script. So it goes to that script alone, and into no list, map or record.
export function createLook({ now, later, onStuck, limit }) {
  let going = false, last = 0, spent = 0, stuck = false, rounds = 1;
  return function look() {
    if (!stuck) {
      const at = now();
      if (!going) { going = true; last = at; spent = 0; later(() => { going = false; }); }
      const gap = at - last;
      if (gap < SOON_MS && rounds < MOST_ROUNDS) rounds *= 2;
      if (gap > LATE_MS) rounds = rounds >> 3 || 1;
      spent += gap < MOST_GAP_MS ? gap : MOST_GAP_MS;
      last = at;
      if (spent < limit) return rounds;
      stuck = true;
      onStuck();
    }
    throw new Error("this script ran for 3 seconds without a pause, so it was stopped");
  };
}
