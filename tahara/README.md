# Luach Tahara · לוח טהרה

An iPhone home-screen app in Hebrew and English:

- **Today / Calendar**: hefsek tahara, seven clean days, mikvah night and separation times, on Hebrew and civil dates.
- **Ask**: prepares a photo and a clear message to send to a rav, and tracks the answer.
- **Guide**: color categories and differing customs, in words, with sources.

It never analyzes a photo's color and never gives a ruling.

## Run and test

    npx serve www            # or any static server
    node --test test/*.test.js

There is no build step. Host the `www` folder on any HTTPS site, open it in Safari, then Share > Add to Home Screen.

## Things to know

- All data is in the phone's local storage. Nothing is sent to a server. Use Setup > Save a backup.
- `www/guide.js` holds all halachic reference text. **A rav has not reviewed it yet.**
- `www/calc.js` does the date math. It assumes no veset kavua, takes the date and time of day as entered, and does not calculate sunset times or the Chabad haflagah count.
- `www/fonts` holds Frank Ruhl Libre and Assistant, under the SIL Open Font License.
