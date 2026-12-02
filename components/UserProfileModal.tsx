import React, { useState, useEffect, useRef } from 'react';
import { X, User, Camera, Upload, Check, Trash2, Edit3, Smartphone } from 'lucide-react';
import { User as UserType } from '../types';
import { updateUserProfile } from '../services/authService';

interface UserProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserType | null;
  onUserUpdated: (updatedUser: UserType) => void;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  isOpen,
  onClose,
  user,
  onUserUpdated,
}) => {
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.emailOrPhone || '');
  const [position, setPosition] = useState(user?.position || 'Staff');
  const [avatar, setAvatar] = useState(user?.avatar || '');
  const [previewError, setPreviewError] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (user) {
      setName(user.name || '');
      setPhone(user.emailOrPhone || '');
      setPosition(user.position || 'Staff');
      setAvatar(user.avatar || '');
      setPreviewError(false);
    }
  }, [user, isOpen]);

  if (!isOpen) return null;

  const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      alert("Please choose an image file under 5MB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const result = event.target?.result as string;
      if (result) {
        setAvatar(result);
        setPreviewError(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      alert("App User Name cannot be empty.");
      return;
    }

    const updated = updateUserProfile({
      name: name.trim(),
      emailOrPhone: phone.trim(),
      avatar: avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(name.trim())}&background=0ea5e9&color=fff`,
      position: position.trim() || 'Staff'
    });

    if (updated) {
      onUserUpdated(updated);
      onClose();
    }
  };

  const handleRemovePhoto = () => {
    const fallbackAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'App User')}&background=0ea5e9&color=fff`;
    setAvatar(fallbackAvatar);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-white rounded-2xl w-full max-w-sm flex flex-col shadow-2xl overflow-hidden border border-gray-100">
        
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-brand-600 to-brand-800 text-white flex items-center justify-between shadow-md">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-white/20 backdrop-blur-md flex items-center justify-center text-white">
              <Edit3 size={18} />
            </div>
            <div>
              <h3 className="text-base font-bold leading-tight">Edit App User Profile</h3>
              <p className="text-[11px] text-blue-100 opacity-90">Update profile photo and name</p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/20 text-white transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSave} className="p-5 space-y-5">
          
          {/* Avatar / Photo Selection Section */}
          <div className="flex flex-col items-center justify-center">
            <div className="relative group cursor-pointer" onClick={() => fileInputRef.current?.click()}>
              <div className="w-24 h-24 rounded-full bg-gradient-to-tr from-brand-500 to-indigo-600 p-1 shadow-lg">
                <div className="w-full h-full rounded-full bg-white overflow-hidden flex items-center justify-center relative">
                  {avatar && !previewError ? (
                    <img 
                      src={avatar} 
                      alt="Profile Avatar" 
                      className="w-full h-full object-cover"
                      onError={() => setPreviewError(true)}
                    />
                  ) : (
                    <div className="w-full h-full bg-brand-50 flex items-center justify-center text-brand-600 font-bold text-2xl">
                      {name ? name.charAt(0).toUpperCase() : <User size={36} />}
                    </div>
                  )}

                  {/* Overlay icon on hover/tap */}
                  <div className="absolute inset-0 bg-black/40 flex flex-col items-center justify-center text-white text-[10px] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                    <Camera size={20} className="mb-0.5" />
                    <span>Change Photo</span>
                  </div>
                </div>
              </div>

              <button 
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="absolute bottom-0 right-0 p-2 bg-brand-600 hover:bg-brand-700 text-white rounded-full shadow-md border-2 border-white transition-transform active:scale-95"
                title="Upload Photo"
              >
                <Camera size={14} />
              </button>
            </div>

            {/* Photo Action Buttons */}
            <input 
              ref={fileInputRef}
              type="file" 
              accept="image/*" 
              className="hidden" 
              onChange={handleImageFileChange}
            />

            <div className="flex gap-2 mt-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 bg-brand-50 text-brand-700 hover:bg-brand-100 border border-brand-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all"
              >
                <Upload size={13} /> Add / Upload Photo
              </button>
              {avatar && (
                <button
                  type="button"
                  onClick={handleRemovePhoto}
                  className="px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-600 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all"
                  title="Reset to Initials"
                >
                  <Trash2 size={13} /> Reset
                </button>
              )}
            </div>
          </div>

          {/* Name Field */}
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">
              App User Name <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <User size={16} className="absolute left-3 top-2.5 text-gray-400" />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter App User Name"
                className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-brand-500 outline-none text-xs font-bold text-gray-900"
                required
              />
            </div>
          </div>

          {/* Mobile Number Field */}
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">
              Mobile Phone Number
            </label>
            <div className="relative">
              <Smartphone size={16} className="absolute left-3 top-2.5 text-gray-400" />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. +91 98765 43210"
                className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-brand-500 outline-none text-xs font-bold text-gray-900 tabular-nums"
              />
            </div>
            <p className="text-[10px] text-gray-500 mt-1">
              Matching your Name & Number loads all work performed by your account on any device.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="pt-2 flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 bg-gray-100 text-gray-700 font-bold rounded-xl hover:bg-gray-200 transition-colors text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 py-2.5 bg-brand-600 text-white font-bold rounded-xl hover:bg-brand-700 shadow-md transition-all text-xs flex items-center justify-center gap-1.5"
            >
              <Check size={16} /> Save Profile
            </button>
          </div>

        </form>
      </div>
    </div>
  );
};
