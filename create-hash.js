// create-hash.js (run once)
const bcrypt = require('bcrypt');
(async()=>{
  console.log(await bcrypt.hash('yourStrongPassword', 10));
})();
