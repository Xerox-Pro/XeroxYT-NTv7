import { GlassControl } from './GlassControl';
import {learnedTerms} from '../lib/localRecommendations.mjs';
import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { fetchJSON } from '../utils';

interface CategoryBarProps {
  onSelectCategory?: (category: string) => void;
  selectedCategory?: string;
}

const fallbackCategories = ['音楽', 'ゲーム', 'アニメ', 'ライブ', '料理', 'エンタメ', 'ニュース', 'テクノロジー', '教育', 'スポーツ'];

export default function CategoryBar({ onSelectCategory, selectedCategory = 'すべて' }: CategoryBarProps) {
  const [interests,setInterests] = useState<string[]>(() => learnedTerms(false,8));
  useEffect(() => { const update=()=>setInterests(learnedTerms(false,8));window.addEventListener('xerox-recommendations-changed',update);window.addEventListener('storage',update);return()=>{window.removeEventListener('xerox-recommendations-changed',update);window.removeEventListener('storage',update);}; },[]);
  const [active, setActive] = useState(selectedCategory);
  const [homeCategories, setHomeCategories] = useState<string[]>(fallbackCategories);
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(true);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetchJSON('/api/home/categories')
      .then(data => {
        if (!cancelled && Array.isArray(data.categories) && data.categories.length > 0) {
          setHomeCategories(data.categories.filter((category: unknown): category is string => typeof category === 'string' && !!category));
        }
      })
      .catch(error => console.warn('Home categories unavailable:', error));
    return () => { cancelled = true; };
  }, []);

  const categories = Array.from(new Set(['すべて', ...interests.filter(term => !/^\d+$/.test(term)), ...homeCategories]));

  useEffect(() => {
    setActive(selectedCategory || 'すべて');
  }, [selectedCategory]);

  const handleScroll = () => {
    if (!scrollContainerRef.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = scrollContainerRef.current;
    setShowLeftArrow(scrollLeft > 10);
    setShowRightArrow(scrollLeft < scrollWidth - clientWidth - 10);
  };

  const scroll = (direction: 'left' | 'right') => {
    if (!scrollContainerRef.current) return;
    const offset = direction === 'left' ? -260 : 260;
    scrollContainerRef.current.scrollBy({ left: offset, behavior: 'smooth' });
  };

  const handleClick = (cat: string) => {
    setActive(cat);
    if (onSelectCategory) {
      onSelectCategory(cat === 'すべて' ? '' : cat);
    }
  };

  return (
    <div className="cinema-genres relative h-14 bg-white border-b border-gray-200 sticky top-14 z-30 select-none shadow-2xs">
      {/* 左スクロールボタン */}
      {showLeftArrow && (
        <div className="absolute left-0 top-0 bottom-0 z-10 flex items-center bg-gradient-to-r from-white via-white/90 to-transparent pr-6 pl-2">
          <GlassControl
            onClick={() => scroll('left')}
            className="p-1.5 rounded-full hover:bg-gray-100 active:scale-95 text-gray-700 bg-white border border-gray-200 shadow-xs transition-transform"
            aria-label="前へスクロール"
          >
            <ChevronLeft size={18} />
          </GlassControl>
        </div>
      )}

      {/* カテゴリ一覧 */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="h-full flex items-center space-x-2.5 px-4 sm:px-6 overflow-x-auto no-scrollbar scroll-smooth"
      >
        {categories.map((cat, idx) => {
          const isActive = active === cat;
          const isHashtag = cat.startsWith('#');

          return (
            <motion.button
              key={`${cat}-${idx}`}
              onClick={() => handleClick(cat)}
              whileTap={{ scale: 0.94 }}
              className={`relative px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                isActive
                  ? 'text-white'
                  : isHashtag
                  ? 'bg-blue-50 text-blue-800 hover:bg-blue-100 border border-blue-200'
                  : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId="activeCategoryPill"
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                  className="absolute inset-0 bg-gray-900 rounded-lg -z-0"
                />
              )}
              <span className="relative z-10">{cat}</span>
            </motion.button>
          );
        })}
      </div>

      {/* 右スクロールボタン */}
      {showRightArrow && (
        <div className="absolute right-0 top-0 bottom-0 z-10 flex items-center bg-gradient-to-l from-white via-white/90 to-transparent pl-6 pr-2">
          <GlassControl
            onClick={() => scroll('right')}
            className="p-1.5 rounded-full hover:bg-gray-100 active:scale-95 text-gray-700 bg-white border border-gray-200 shadow-xs transition-transform"
            aria-label="次へスクロール"
          >
            <ChevronRight size={18} />
          </GlassControl>
        </div>
      )}
    </div>
  );
}
