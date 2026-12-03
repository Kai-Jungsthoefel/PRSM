import { render } from 'preact';
import { App } from './components/App';
import { initStore } from './store';
import './styles.css';

render(<App />, document.getElementById('app')!);
void initStore();
