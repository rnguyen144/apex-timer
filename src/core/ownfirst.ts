// Cars whose engine computer serves either the maker's questions or the standard ones, not both (seen on a 2016 328i GT): after a standard
// question BMW's own stay unanswered, as it seems until the ignition has been off. So ask only the maker's questions, and fall back to the
// standard ones when those get no answer.
export class OwnFirst {
  /** Standard questions are in use; the maker's engine values are missing. */
  mixed = false;
  private from = NaN; private gone = NaN;
  private patience = 7000; private off = 3000;
  reset() { this.mixed = false; this.from = this.gone = NaN; }
  /** Once a second. now: ms; ok: the board says the car is there; heard: when the engine computer last answered a question of the maker's, ms or NaN. */
  step(now: number, ok: boolean, heard: number) {
    if (!ok) {
      if (Number.isNaN(this.gone)) this.gone = now;
      else if (now - this.gone >= this.off) { this.mixed = false; this.from = NaN; }         // ignition off: a new chance
      return;
    }
    this.gone = NaN;
    if (Number.isNaN(this.from)) this.from = now;
    // one that did answer gets longer: the board asks a silent one again only after 20 s
    const late = Number.isNaN(heard) || heard < this.from ? now - this.from > this.patience : now - heard > this.patience + 20000;
    if (!this.mixed && late) this.mixed = true;
  }
}
