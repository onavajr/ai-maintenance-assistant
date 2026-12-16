const mongoose = require('mongoose');
const schema = new mongoose.Schema({ _id: String, used: { type: Number, default: 0, min: 0 } });
module.exports = mongoose.model('AIGlobalBudget', schema);
