// Catches a screen that breaks while drawing, so the app never goes blank. It
// sits under the lock and the privacy cover, the same as the screens do.
import { Component, Fragment, type ReactNode } from "react";

import { report } from "../reporting/report";
import { t } from "../strings";
import { Button, Screen, Title } from "./ui";

type Props = {
  /** The route on screen, such as "(app)/home", for the report. */
  screen: string;
  children: ReactNode;
};

export class ErrorBoundary extends Component<Props, { failed: boolean; tries: number }> {
  state = { failed: false, tries: 0 };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    report(error, this.props.screen);
  }

  tryAgain = () => this.setState(({ tries }) => ({ failed: false, tries: tries + 1 }));

  render() {
    if (this.state.failed) {
      return (
        <Screen testID="error-scroll">
          <Title>{t("problemTitle")}</Title>
          <Button label={t("tryAgain")} onPress={this.tryAgain} />
        </Screen>
      );
    }
    // A new key, so Try Again draws everything afresh.
    return <Fragment key={this.state.tries}>{this.props.children}</Fragment>;
  }
}
