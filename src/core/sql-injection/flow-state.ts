/**
 * The state of the analysis at one point of a function: the value of every variable, the paths a check has proven
 * safe, and whether the point can be reached at all.
 */
import { join, textTaint, UNKNOWN, type Proof, type Value } from "./values.js";

/** Names visible in a block, each bound to the number that identifies its variable. */
export class Scope {
  private readonly names = new Map<string, number>();

  constructor(private readonly parent?: Scope) {}

  declare(name: string, id: number): void {
    this.names.set(name, id);
  }

  resolve(name: string): number | undefined {
    return this.names.get(name) ?? this.parent?.resolve(name);
  }
}

/** Whether `path` is `root` or something inside it (`#1.query` is inside `#1`). */
function isWithin(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}.`);
}

/** The state at one program point. */
export class FlowState {
  /** Set after `return`, `throw`, `break` or `continue`: what follows does not run. */
  dead = false;

  constructor(
    private variables = new Map<number, Value>(),
    private known = new Map<string, Value>(),
  ) {}

  copy(): FlowState {
    const copy = new FlowState(new Map(this.variables), new Map(this.known));
    copy.dead = this.dead;
    return copy;
  }

  variable(id: number): Value {
    return this.variables.get(id) ?? UNKNOWN;
  }

  /** What is known about one path, when a check or an assignment said more than its variable does. */
  knownPath(path: string): Value | undefined {
    return this.known.get(path);
  }

  setVariable(id: number, value: Value): void {
    this.forget(`#${id}`);
    this.variables.set(id, value);
  }

  /** Changes a variable in place (an array that grew): what was proven about its own path no longer holds. */
  setPath(path: string, value: Value): void {
    this.forget(path);
    this.known.set(path, value);
  }

  /**
   * What is proven safe about `root` and the paths inside it, by the part of the path after `root` (`""`, `.sort`).
   * A path that was assigned request input is left out.
   */
  provenWithin(root: string): Map<string, Value> {
    const proven = new Map<string, Value>();
    for (const [path, value] of this.known) {
      if (isWithin(path, root) && (textTaint(value) === undefined || (value.safeIn ?? "") !== "")) proven.set(path.slice(root.length), value);
    }
    return proven;
  }

  /** Applies what a check proved. Unlike an assignment it does not change the value, so stored conditions still hold. */
  apply(proofs: readonly Proof[]): void {
    for (const { path, value } of proofs) {
      for (const key of [...this.known.keys()]) if (isWithin(key, path)) this.known.delete(key);
      this.known.set(path, value);
    }
  }

  /** Drops everything that was proven about a path, including conditions stored in other variables. */
  private forget(path: string): void {
    for (const key of [...this.known.keys()]) if (isWithin(key, path)) this.known.delete(key);
    for (const [id, value] of this.variables) {
      const { refinement } = value;
      if (refinement === undefined) continue;
      const keep = (proofs: readonly Proof[]): Proof[] => proofs.filter((proof) => !isWithin(proof.path, path) && !isWithin(path, proof.path));
      this.variables.set(id, { ...value, refinement: { whenTrue: keep(refinement.whenTrue), whenFalse: keep(refinement.whenFalse) } });
    }
  }

  /** The state where this one and `other` meet. A path stays checked only when it was checked on both ways. */
  meet(other: FlowState): FlowState {
    if (this.dead) return other;
    if (other.dead) return this;
    const variables = new Map(this.variables);
    for (const [id, value] of other.variables) {
      const mine = variables.get(id);
      variables.set(id, mine === undefined ? value : join(mine, value));
    }
    const known = new Map<string, Value>();
    for (const [path, value] of this.known) {
      const theirs = other.known.get(path);
      if (theirs !== undefined) known.set(path, join(value, theirs));
    }
    return new FlowState(variables, known);
  }
}
