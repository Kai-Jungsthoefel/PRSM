import { render } from 'preact';
import { App } from './components/App';
import { initControl } from './control';
import { initDictation } from './dictation';
import { PLATFORM } from './platform';
import { initStore } from './store';
import './styles.css';

// for per-system styles, e.g. room for the Mac's window buttons
document.documentElement.dataset.platform = PLATFORM;
render(<App />, document.getElementById('app')!);
void initStore();
initDictation();
// requests of agents (`prsm`, MCP) from the terminals
initControl();
