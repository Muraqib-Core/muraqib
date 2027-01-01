import type { ReactNode } from "react";

export interface DocSection {
  readonly id: string;
  readonly title: string;
  /** Words the search finds the section by besides its title: option names, file names, rule codes. */
  readonly keywords?: string;
  readonly body: ReactNode;
}

export interface DocPage {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly description: string;
  readonly intro?: ReactNode;
  readonly sections: readonly DocSection[];
}
