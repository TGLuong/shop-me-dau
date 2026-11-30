/** @type {import('tailwindcss').Config} */
export default {
  content: ['./public/index.html', './public/app.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'sans-serif'],
        serif: ['"Playfair Display"', 'serif'],
      },
      colors: {
        boutique: {
          cream: '#FDFBF9',
          blush: '#FAF0EE',
          rose: '#E8B4B8',
          roseDark: '#C87D84',
          gold: '#C5A059',
          charcoal: '#2A2627',
          muted: '#7A7274',
          border: '#EFE6E4',
        },
      },
    },
  },
};
