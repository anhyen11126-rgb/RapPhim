import mongoose from 'mongoose';
import Expense from './Expense.js';

const PlannedExpense = mongoose.models.PlannedExpense
  || mongoose.model('PlannedExpense', Expense.schema.clone());

export default PlannedExpense;
