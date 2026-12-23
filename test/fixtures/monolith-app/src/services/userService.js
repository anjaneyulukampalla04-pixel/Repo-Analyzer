import { UserModel } from '../models/userModel.js';
import { findUserById } from '../db/userRepo.js';

export async function getUserProfile(id) {
  const row = await findUserById(id);
  return new UserModel(row);
}
