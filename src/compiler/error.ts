/** An error with a position. position is a character offset in the original code. */
export class CompileError extends Error {
  readonly position: number;
  constructor(message: string, position: number) {
    super(message);
    this.position = position;
  }
}
