// For moving somebody on once an action has worked.
import { useNavigation } from "expo-router";
import { useEffect, useRef } from "react";

/**
 * Whether the screen that asks is still drawn and in front, so someone who has left
 * isn't moved again. Focus isn't enough: another community draws a screen afresh, and
 * to navigation it's still the same one.
 */
export function useStillInFront(): () => boolean {
  const navigation = useNavigation();
  const drawn = useRef(true);
  useEffect(() => {
    drawn.current = true;
    return () => {
      drawn.current = false;
    };
  }, []);
  return () => drawn.current && navigation.isFocused();
}
