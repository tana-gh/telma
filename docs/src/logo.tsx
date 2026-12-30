import { view } from "telmajs/dom";
import dark from "../../assets/logo/telma-horizontal-dark.svg?no-inline";
import light from "../../assets/logo/telma-horizontal-light.svg?no-inline";

/** The logo with the name. The style sheet shows the one for the theme, so that it is right before the script starts. */
export const Logo = view(() => (
  <>
    <img class="logo in-light" src={light} alt="Telma" width={924} height={256} />
    <img class="logo in-dark" src={dark} alt="Telma" width={924} height={256} />
  </>
));
