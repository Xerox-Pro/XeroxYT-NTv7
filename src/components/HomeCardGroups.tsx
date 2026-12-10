import type {ReactElement} from 'react';

export default function HomeCardGroups({cards, sizes}: {cards: ReactElement[]; sizes: string[]}) {
  const rows: ReactElement[] = [];
  for (let index = 0; index < cards.length;) {
    const feature = sizes[index] === 'large' ? 'left'
      : sizes[index] === 'small' && sizes[index + 2] === 'large' ? 'right' : undefined;
    if (feature) {
      rows.push(<div key={cards[index].key} className="home-feature-group" data-feature-side={feature}>
        {cards.slice(index, index + 3)}
      </div>);
      index += 3;
    } else {
      rows.push(cards[index]);
      index++;
    }
  }
  return rows;
}
