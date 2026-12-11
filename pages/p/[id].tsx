import { SynthApp } from '../../src/ui/SynthApp';
import type { Props } from './[id].server';
import '../../src/ui/styles.css';

export default function SharedPatchPage(props: Props) {
  return <SynthApp initial={props} />;
}
